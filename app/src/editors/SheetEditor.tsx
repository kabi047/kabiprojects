import { useEffect, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { baseName, downloadBlob, escapeHtml, extOf, printHtml } from "../utils";
import { ask, confirmBox } from "../dialogs";

type Grid = string[][];
type Sheet = { name: string; grid: Grid };

const colName = (i: number) => {
  let s = "";
  for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
};

function sheetToGrid(ws: XLSX.WorkSheet): Grid {
  const ref = ws["!ref"];
  if (!ref) return [[""]];
  const range = XLSX.utils.decode_range(ref);
  const grid: Grid = [];
  for (let r = 0; r <= range.e.r; r++) {
    const row: string[] = [];
    for (let c = 0; c <= range.e.c; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      row.push(cell ? (cell.f ? "=" + cell.f : cell.w ?? String(cell.v ?? "")) : "");
    }
    grid.push(row);
  }
  return grid;
}

function gridToSheet(grid: Grid): XLSX.WorkSheet {
  const ws: XLSX.WorkSheet = {};
  let maxC = 0;
  grid.forEach((row, r) =>
    row.forEach((v, c) => {
      if (v === "") return;
      maxC = Math.max(maxC, c);
      const addr = XLSX.utils.encode_cell({ r, c });
      // A cached value is required or SheetJS drops the cell; spreadsheet apps recalculate on open.
      if (v.startsWith("=") && v.length > 1) ws[addr] = { t: "n", f: v.slice(1), v: 0 };
      else if (/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(v.trim())) ws[addr] = { t: "n", v: +v };
      else if (/^(true|false)$/i.test(v)) ws[addr] = { t: "b", v: v.toLowerCase() === "true" };
      else ws[addr] = { t: "s", v };
    }),
  );
  ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(0, grid.length - 1), c: maxC } });
  return ws;
}

const normalize = (g: Grid, minRows = 30, minCols = 10): Grid => {
  const cols = Math.max(minCols, ...g.map((r) => r.length));
  const rows = Math.max(minRows, g.length);
  return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => g[r]?.[c] ?? ""));
};

const PAGE = 300;

export default function SheetEditor({ file }: { file: File }) {
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [active, setActive] = useState(0);
  const [sel, setSel] = useState<[number, number]>([0, 0]);
  const [editing, setEditing] = useState<string | null>(null);
  const [barEdit, setBarEdit] = useState(false);
  const [shownRows, setShownRows] = useState(PAGE);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    (async () => {
      try {
        const ext = extOf(file.name);
        const wb =
          ext === "csv" || ext === "tsv"
            ? XLSX.read(await file.text(), { type: "string", FS: ext === "tsv" ? "\t" : undefined, raw: true })
            : XLSX.read(await file.arrayBuffer(), { cellFormula: true });
        setSheets(wb.SheetNames.map((name) => ({ name, grid: normalize(sheetToGrid(wb.Sheets[name])) })));
      } catch (e: any) {
        setError("Couldn't open this spreadsheet: " + (e?.message ?? e));
      }
    })();
  }, [file]);

  const sheet = sheets[active];
  const setGrid = (fn: (g: Grid) => Grid) =>
    setSheets((ss) => ss.map((s, i) => (i === active ? { ...s, grid: fn(s.grid) } : s)));

  const setCell = (r: number, c: number, v: string) =>
    setGrid((g) => g.map((row, ri) => (ri === r ? row.map((x, ci) => (ci === c ? v : x)) : row)));

  const commitEdit = () => {
    if (editing !== null) setCell(sel[0], sel[1], editing);
    setEditing(null);
    setBarEdit(false);
    gridRef.current?.focus();
  };

  const move = (dr: number, dc: number) => {
    if (!sheet) return;
    const r = Math.max(0, Math.min(sheet.grid.length - 1, sel[0] + dr));
    const c = Math.max(0, Math.min(sheet.grid[0].length - 1, sel[1] + dc));
    setSel([r, c]);
    if (r >= shownRows) setShownRows(r + PAGE);
  };

  const onGridKey = (e: React.KeyboardEvent) => {
    if (e.target !== gridRef.current) return; // keys inside the cell input
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // Start editing; keys typed before the cell input takes focus are appended
      // (functional update, so fast typing never loses characters).
      e.preventDefault();
      setEditing((v) => (v ?? "") + e.key);
      return;
    }
    if (editing !== null) return;
    const keys: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Enter: [1, 0], Tab: [0, 1] };
    if (keys[e.key]) {
      e.preventDefault();
      move(...keys[e.key]);
    } else if (e.key === "Delete" || e.key === "Backspace") setCell(sel[0], sel[1], "");
    else if (e.key === "F2") setEditing(sheet.grid[sel[0]][sel[1]]);
    else if ((e.ctrlKey || e.metaKey) && e.key === "c") navigator.clipboard?.writeText(sheet.grid[sel[0]][sel[1]]);
  };

  useEffect(() => {
    if (editing !== null && !barEdit) inputRef.current?.focus();
  }, [editing !== null, barEdit]);

  // Paste a block of cells (e.g. copied from Excel) at the selection.
  const onPaste = (e: React.ClipboardEvent) => {
    if (editing !== null) return;
    const text = e.clipboardData.getData("text/plain");
    if (!text) return;
    e.preventDefault();
    const rows = text.replace(/\r?\n$/, "").split(/\r?\n/).map((l) => l.split("\t"));
    setGrid((g) => {
      const out = normalize(g, sel[0] + rows.length, sel[1] + Math.max(...rows.map((r) => r.length)));
      rows.forEach((row, i) => row.forEach((v, j) => (out[sel[0] + i][sel[1] + j] = v)));
      return out;
    });
  };

  const ops = {
    addRow: () => setGrid((g) => [...g.slice(0, sel[0] + 1), Array(g[0].length).fill(""), ...g.slice(sel[0] + 1)]),
    delRow: () => setGrid((g) => (g.length > 1 ? g.filter((_, i) => i !== sel[0]) : g)),
    addCol: () => setGrid((g) => g.map((r) => [...r.slice(0, sel[1] + 1), "", ...r.slice(sel[1] + 1)])),
    delCol: () => setGrid((g) => (g[0].length > 1 ? g.map((r) => r.filter((_, i) => i !== sel[1])) : g)),
    sort: async (dir: 1 | -1) => {
      const hasHeader = await confirmBox("Does row 1 contain headers? They will stay at the top.", "Yes, keep row 1");
      setGrid((g) => {
        const head = hasHeader ? g.slice(0, 1) : [];
        const body = g.slice(head.length);
        const filled = body.filter((r) => r.some((v) => v !== ""));
        const empty = body.filter((r) => r.every((v) => v === ""));
        filled.sort((a, b) => {
          const x = a[sel[1]], y = b[sel[1]];
          const nx = parseFloat(x), ny = parseFloat(y);
          const cmp = !isNaN(nx) && !isNaN(ny) ? nx - ny : x.localeCompare(y, undefined, { numeric: true });
          return cmp * dir;
        });
        return [...head, ...filled, ...empty];
      });
    },
    addSheet: () => {
      setSheets((ss) => [...ss, { name: `Sheet${ss.length + 1}`, grid: normalize([[""]]) }]);
      setActive(sheets.length);
    },
    renameSheet: async () => {
      const n = await ask("Sheet name:", sheet.name);
      if (n) setSheets((ss) => ss.map((s, i) => (i === active ? { ...s, name: n.slice(0, 31) } : s)));
    },
    deleteSheet: async () => {
      if (sheets.length < 2 || !(await confirmBox(`Delete sheet "${sheet.name}"?`, "Delete"))) return;
      setSheets((ss) => ss.filter((_, i) => i !== active));
      setActive(0);
    },
  };

  const trimmed = (g: Grid) => {
    let rows = g.length;
    while (rows > 1 && g[rows - 1].every((v) => v === "")) rows--;
    let cols = g[0].length;
    while (cols > 1 && g.every((r) => r[cols - 1] === "")) cols--;
    return g.slice(0, rows).map((r) => r.slice(0, cols));
  };

  const save = (fmt: "xlsx" | "csv" | "ods" | "html" | "pdf") => {
    const name = baseName(file.name);
    if (fmt === "pdf") {
      const g = trimmed(sheet.grid);
      const html = `<h2>${escapeHtml(sheet.name)}</h2><table>${g.map((r) => `<tr>${r.map((v) => `<td>${escapeHtml(v)}</td>`).join("")}</tr>`).join("")}</table>`;
      return printHtml(name, html, "table{font-size:11px}", true);
    }
    if (fmt === "csv") {
      // Written straight from the grid so formulas and text keep exactly what the user typed.
      const cell = (v: string) => (/[",\n\r]/.test(v) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
      const csv = trimmed(sheet.grid).map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
      const suffix = sheets.length > 1 ? `-${sheet.name}` : "";
      return downloadBlob(new Blob([csv], { type: "text/csv" }), `${name}${suffix}.csv`);
    }
    const wb = XLSX.utils.book_new();
    const list = sheets;
    list.forEach((s) => XLSX.utils.book_append_sheet(wb, gridToSheet(trimmed(s.grid)), s.name));
    const out = XLSX.write(wb, { bookType: fmt, type: "array" });
    const types = { xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ods: "application/vnd.oasis.opendocument.spreadsheet", html: "text/html" };
    downloadBlob(new Blob([out], { type: types[fmt] }), `${name}.${fmt}`);
  };

  if (error) return <div className="error">{error}</div>;
  if (!sheet) return <div className="loading">Opening spreadsheet…</div>;

  const cols = sheet.grid[0].length;
  const visible = sheet.grid.slice(0, shownRows);

  return (
    <div className="editor sheet-editor">
      <div className="toolbar">
        <div className="group">
          <span className="group-label">Rows</span>
          <button className="btn" onClick={ops.addRow}>+ Row</button>
          <button className="btn" onClick={ops.delRow}>− Row</button>
          <span className="group-label">Cols</span>
          <button className="btn" onClick={ops.addCol}>+ Col</button>
          <button className="btn" onClick={ops.delCol}>− Col</button>
          <button className="btn" onClick={() => ops.sort(1)}>Sort A→Z</button>
          <button className="btn" onClick={() => ops.sort(-1)}>Sort Z→A</button>
        </div>
        <div className="group">
          <span className="group-label">Save as</span>
          <button className="btn primary" onClick={() => save("xlsx")}>Excel</button>
          <button className="btn" onClick={() => save("csv")}>CSV</button>
          <details className="menu">
            <summary className="btn">More ▾</summary>
            <div className="menu-items">
              <button onClick={() => save("ods")}>OpenDocument (.ods)</button>
              <button onClick={() => save("html")}>Web page (.html)</button>
              <button onClick={() => save("pdf")}>PDF (.pdf)</button>
            </div>
          </details>
        </div>
      </div>

      <div className="formula-bar">
        <span className="cell-ref">{colName(sel[1])}{sel[0] + 1}</span>
        <input
          value={editing ?? sheet.grid[sel[0]][sel[1]]}
          onFocus={() => {
            setBarEdit(true);
            if (editing === null) setEditing(sheet.grid[sel[0]][sel[1]]);
          }}
          onChange={(e) => setEditing(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") { commitEdit(); move(1, 0); }
            if (e.key === "Escape") { setEditing(null); setBarEdit(false); gridRef.current?.focus(); }
          }}
          onBlur={() => barEdit && commitEdit()}
          placeholder="Cell value or =FORMULA (formulas are kept in Excel, shown as text here)"
        />
      </div>

      <div className="grid-scroll" ref={gridRef} tabIndex={0} onKeyDown={onGridKey} onPaste={onPaste}>
        <table className="grid">
          <thead>
            <tr>
              <th className="corner" />
              {Array.from({ length: cols }, (_, c) => (
                <th key={c} className={c === sel[1] ? "hl" : ""}>{colName(c)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((row, r) => (
              <tr key={r}>
                <th className={r === sel[0] ? "hl" : ""}>{r + 1}</th>
                {row.map((v, c) => {
                  const isSel = r === sel[0] && c === sel[1];
                  return (
                    <td
                      key={c}
                      className={(isSel ? "sel " : "") + (/^-?\d/.test(v) ? "num" : "")}
                      onMouseDown={() => {
                        if (editing !== null) commitEdit();
                        setSel([r, c]);
                      }}
                      onDoubleClick={() => setEditing(v)}
                    >
                      {isSel && editing !== null && !barEdit ? (
                        <input
                          ref={inputRef}
                          className="cell-input"
                          value={editing}
                          onChange={(e) => setEditing(e.target.value)}
                          onBlur={commitEdit}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") { e.preventDefault(); commitEdit(); move(1, 0); }
                            else if (e.key === "Tab") { e.preventDefault(); commitEdit(); move(0, e.shiftKey ? -1 : 1); }
                            else if (e.key === "Escape") { setEditing(null); gridRef.current?.focus(); }
                          }}
                        />
                      ) : (
                        v
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {shownRows < sheet.grid.length && (
          <button className="btn show-more" onClick={() => setShownRows((n) => n + PAGE * 3)}>
            Show more rows ({sheet.grid.length - shownRows} hidden)
          </button>
        )}
      </div>

      <div className="sheet-tabs">
        {sheets.map((s, i) => (
          <button key={i} className={"sheet-tab" + (i === active ? " active" : "")} onClick={() => { setActive(i); setSel([0, 0]); setShownRows(PAGE); }} onDoubleClick={ops.renameSheet}>
            {s.name}
          </button>
        ))}
        <button className="sheet-tab add" onClick={ops.addSheet} title="Add sheet">+</button>
        {sheets.length > 1 && <button className="sheet-tab" onClick={ops.deleteSheet} title="Delete this sheet">🗑</button>}
        <span className="muted small">Double-click a tab to rename · type to edit · paste blocks from Excel</span>
      </div>
    </div>
  );
}
