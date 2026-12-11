import fs from "fs";
import { PDFDocument, StandardFonts, rgb, degrees } from "pdf-lib";
import { Document, Packer, Paragraph, HeadingLevel, TextRun } from "docx";
import * as XLSX from "xlsx";
const out = process.argv[2];
const pdf = await PDFDocument.create();
const f = await pdf.embedFont(StandardFonts.Helvetica);
for (let i = 1; i <= 3; i++) { const p = pdf.addPage([595, 842]); p.drawText(`Hello page ${i}`, { x: 60, y: 760, size: 28, font: f, color: rgb(0,0,0.6) }); if (i===3) p.setRotation(degrees(90)); }
fs.writeFileSync(`${out}/sample.pdf`, await pdf.save());
const doc = new Document({ sections: [{ children: [ new Paragraph({ text: "Quarterly report", heading: HeadingLevel.HEADING_1 }), new Paragraph({ children: [new TextRun({ text: "Bold part ", bold: true }), new TextRun("and normal text.")] }) ] }] });
fs.writeFileSync(`${out}/sample.docx`, await Packer.toBuffer(doc));
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Item","Qty","Price"],["Apple",3,1.5],["Pear",5,2]]), "Fruit");
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["x"],[1]]), "Other");
fs.writeFileSync(`${out}/sample.xlsx`, XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
fs.writeFileSync(`${out}/notes.md`, "# Title\n\nSome *markdown* with a [link](https://example.com).\n\n- one\n- two\n");
fs.writeFileSync(`${out}/data.json`, '{"a":1,"b":[1,2,3]}');
fs.writeFileSync(`${out}/blob.bin`, Buffer.from([0,1,2,3,255,65,66,67]));
