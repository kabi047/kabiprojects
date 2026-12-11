# AnyFile Studio

An offline app that opens, edits and converts PDFs, images, Word documents, spreadsheets, text, code and media.
Everything runs on your device. Files are never uploaded, and once the app has loaded it works with no internet.

It's a Progressive Web App (PWA). Host it once on any static web host, open it, and click **Install** in the
browser's address bar. You then get a desktop or phone app that starts offline. When installed, it also appears
in the operating system's "Open with" menu for PDFs, images, .docx, .xlsx and text files.

## What it can do

| File type | Open | Edit | Save / convert to |
|---|---|---|---|
| **PDF** | view all pages | reorder (drag), rotate, delete, insert blank pages, merge other PDFs or images, add text (any language), whiteout, highlight, boxes, freehand drawing, images, signatures | PDF, compressed PDF, extracted pages, one PDF per page, PNG/JPG per page, plain text |
| **Images** (PNG, JPG, WebP, GIF, BMP, SVG, AVIF) | ✓ | crop, resize, rotate, flip, brightness/contrast/saturation, black & white, sepia, blur, draw, add text, undo/redo | PNG, JPG, WebP (with quality slider and size preview), PDF |
| **Word** (.docx), HTML, Markdown, RTF, ODT, old .doc (text only) | ✓ | rich text: headings, bold/italic/underline/strike, colours, highlight, lists, alignment, links, images, tables | Word (.docx), PDF (via print), HTML, Markdown, plain text |
| **Spreadsheets** (.xlsx, .xls, .ods, .csv, .tsv) | ✓ (all sheets) | edit cells, formulas kept, add/delete rows and columns, sort, paste blocks from Excel, add/rename/delete sheets | Excel (.xlsx), CSV, OpenDocument (.ods), HTML, PDF (via print) |
| **Text & code** (txt, md, json, xml, yaml, js, py, …) | ✓ | find & replace, case changes, sort lines, trim, Markdown live preview, JSON format/minify | same file, .txt, .md, .html, PDF, any extension |
| **Audio & video** | play | change speed, save a video frame as an image | — |
| **Anything else** | hex viewer | can be re-opened with the text editor ("Open with") | — |

Quick tools on the home screen: **Images → PDF**, **Merge PDFs**, and **batch compress/convert images**.

## Run it

```bash
cd app
npm install
npm run dev        # development server
npm run build      # production build in app/dist
npm run preview    # serve the production build on http://localhost:4173
```

To publish it, upload `app/dist` to any static host (GitHub Pages, Netlify, Cloudflare Pages, Vercel, or your
own server). It needs no backend. The app uses relative paths, so it also works from a sub-folder.

## Tests

`tests/e2e.cjs` drives the real app in Chromium. It creates sample PDF, DOCX, XLSX, Markdown, JSON and binary
files, edits each one, saves them, and checks the downloaded files (page rotations, .docx round-trip, formulas
in .xlsx, CSV output, and so on). It also reloads the app with the network turned off to confirm it works offline.

```bash
npm run build && npm run preview   # in one terminal
npm run test:e2e                   # in another (needs Playwright + Chromium)
```

## Known limits

- **PDF:** you can add text and cover old text with whiteout, but you can't change the existing text in place.
  "Recommended" and "Smallest" compression turn pages into images, so their text is no longer selectable.
  "Light" keeps the text.
- **Word:** complex layouts (text boxes, columns, exact fonts, tracked changes) are simplified when opened.
- **Spreadsheets:** formulas are kept and saved, but they are shown as text in the app. Excel and LibreOffice
  calculate them when the file is opened. Cell styling (colours, fonts, merged cells) isn't kept.
- **PowerPoint, HEIC photos and some video codecs** can't be edited. HEIC and some video formats only open if
  the browser on that device supports them.

## How it's built

React + TypeScript + Vite, with `vite-plugin-pwa` for the offline service worker. File handling uses pdf.js
(PDF rendering), pdf-lib (PDF editing), mammoth (reading .docx), docx (writing .docx), SheetJS (spreadsheets),
marked (Markdown) and the browser's canvas (images). All of these are bundled and precached, so nothing is
fetched from the network at runtime.
