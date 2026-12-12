import { marked } from "marked";
import JSZip from "jszip";
import { escapeHtml, extOf } from "../utils";

/** Convert whatever document we were given into editable HTML. */
export async function loadAsHtml(file: File): Promise<{ html: string; note?: string }> {
  const ext = extOf(file.name);
  if (ext === "docx") {
    const mammoth: any = (await import("mammoth")).default ?? (await import("mammoth"));
    const res = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
    const lost = res.messages.filter((m: any) => m.type === "warning").length;
    return { html: res.value, note: lost ? "Some advanced Word formatting (e.g. text boxes, exact fonts) isn't shown." : undefined };
  }
  if (ext === "md" || ext === "markdown") return { html: await marked.parse(await file.text()) };
  if (ext === "html" || ext === "htm") {
    const doc = new DOMParser().parseFromString(await file.text(), "text/html");
    doc.querySelectorAll("script, style, link, meta").forEach((n) => n.remove());
    return { html: doc.body.innerHTML };
  }
  if (ext === "odt") {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const xml = await zip.file("content.xml")?.async("string");
    if (!xml) throw new Error("Not a valid OpenDocument file");
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    const out: string[] = [];
    doc.querySelectorAll("h, p, list-item").forEach((n) => {
      if (n.localName === "list-item") return;
      const text = escapeHtml(n.textContent ?? "");
      if (n.localName === "h") out.push(`<h${n.getAttribute("text:outline-level") ?? 2}>${text}</h${n.getAttribute("text:outline-level") ?? 2}>`);
      else out.push(`<p>${text || "<br>"}</p>`);
    });
    return { html: out.join(""), note: "OpenDocument opened as plain paragraphs (formatting simplified)." };
  }
  if (ext === "rtf") {
    return { html: textToHtml(rtfToText(await file.text())), note: "RTF opened as plain text (formatting simplified)." };
  }
  if (ext === "doc") {
    // Old binary Word: pull out readable text runs.
    const bytes = new Uint8Array(await file.arrayBuffer());
    const text = extractLegacyText(bytes);
    return { html: textToHtml(text), note: "Old .doc format: only the text could be recovered. Save as .docx to keep it." };
  }
  return { html: textToHtml(await file.text()) };
}

function textToHtml(text: string) {
  return text
    .split(/\r?\n/)
    .map((l) => `<p>${l ? escapeHtml(l) : "<br>"}</p>`)
    .join("");
}

function rtfToText(rtf: string) {
  return rtf
    .replace(/\\par[d]?/g, "\n")
    .replace(/\{\\\*[^{}]*\}/g, "")
    .replace(/\\'([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\u(-?\d+)\??/g, (_, n) => String.fromCharCode(n < 0 ? +n + 65536 : +n))
    .replace(/\\[a-z]+-?\d* ?/gi, "")
    .replace(/[{}]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractLegacyText(bytes: Uint8Array) {
  // Word 97-2003 stores text as UTF-16LE or 8-bit; take long printable runs of either.
  const runs: string[] = [];
  let cur = "";
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const c = bytes[i] | (bytes[i + 1] << 8);
    if ((c >= 32 && c < 0xd800) || c === 13 || c === 10 || c === 9) cur += c === 13 ? "\n" : String.fromCharCode(c);
    else {
      if (cur.replace(/\s/g, "").length > 20) runs.push(cur);
      cur = "";
    }
  }
  if (cur.replace(/\s/g, "").length > 20) runs.push(cur);
  return runs.join("\n").trim() || "(No readable text found)";
}


export async function loadDocumentHtml(file: File) {
  return (await loadAsHtml(file)).html;
}
