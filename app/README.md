# AnyFile Studio

One app that opens, edits and converts almost any file. It runs on **Windows**, **Android** and the web.
Everything happens on the device:

- No account, no uploads and no tracking.
- The Android app has no internet permission.
- The Windows app blocks all network access.

**To publish in the Google Play Store and Microsoft Store, read [`store/PUBLISHING.md`](store/PUBLISHING.md).**
The store listing text and the privacy policy are in [`store/`](store/).

## Tools (72)

| Group | Tools |
|---|---|
| **Organize PDF** | Merge (PDFs + images), Split (each page / every N / ranges), Remove pages, Extract pages, Organize visually, Rotate |
| **Optimize PDF** | Compress (lossless / recommended / extreme), Repair, OCR (searchable PDF) |
| **Convert to PDF** | JPG/PNG/HEIC/RAW/TIFF/PSD → PDF, Scan to PDF (camera, document clean-up), Word, PowerPoint, Excel, HTML, Text/Markdown/code |
| **Convert from PDF** | PDF → JPG/PNG/WebP, Word (editable or exact), PowerPoint, Excel, Text |
| **Edit & sign** | Edit PDF (text, images, shapes, highlight, draw, white-out), Sign, Watermark (text/image), Page numbers, Crop, Redact (true removal), Flatten, Grayscale, Properties |
| **Security** | Protect with password (AES-256), Unlock, Compare documents |
| **Images** | Compress, Resize, Convert (JPG/PNG/WebP/BMP/ICO), HEIC → JPG, RAW → JPG, Rotate/flip, Watermark, Remove GPS & metadata, Photo editor, Image → text (OCR) |
| **Video & audio** | Convert video (MP4/MOV/MKV/WebM/AVI), Compress video, Trim, Video → MP3, Video → GIF, Mute, Rotate/resize, Change speed, Screenshot, Convert audio, Volume/normalise, Join audio, Photo slideshow |
| **Documents & data** | Word editor, Word → TXT/HTML/MD, Text/MD/HTML → Word, PowerPoint viewer & → images, Spreadsheet editor, Excel ⇄ CSV ⇄ JSON ⇄ ODS, Markdown ⇄ HTML, Code editor (100+ languages), EPUB reader |
| **Files** | Create ZIP, Open/extract ZIP, Checksums (SHA-1/256/512), Base64 |

Any other file opens in a viewer: a hex viewer for unknown files, and "Open with" lets you choose a different viewer.

Engines bundled inside the app:
- pdf.js and pdf-lib (PDF)
- QPDF compiled to WebAssembly (passwords and repair)
- FFmpeg compiled to WebAssembly (video and audio)
- Tesseract (OCR, with the English model)
- SheetJS, mammoth and docx (Office files)
- heic2any, UTIF and ag-psd (HEIC, TIFF and PSD images)
- CodeMirror (code editor)

## Project layout

```
app/
  src/              React + TypeScript app (shared by every platform)
    tools/          tool registry (declarative options + run functions) and the ToolRunner screen
    engines/        PDF, image, OCR, video, QPDF and Office conversion engines
    editors/        PDF, image, Word, spreadsheet, code, slides, ZIP, EPUB, media and hex editors/viewers
    platform.ts     saving files on Windows (native dialog), Android (Documents + share) and web
  electron/         Windows desktop shell (network blocked, Save dialogs, Open with)
  android/          Android project (Capacitor), incl. the Open with / Share plugin
  store/            privacy policy, store listing, publishing guide, store icon
  tests/            browser tests: e2e.cjs (editors) and tools.cjs (59 real conversions)
.github/workflows/build-apps.yml   builds and tests everything on every push
```

## Build

Normally GitHub Actions builds everything. To build on your own computer:

```bash
cd app
npm ci
npm run dev                  # develop in the browser
npm run build                # web build in dist/ (also used by the apps)
npm run dist:win             # Windows installer + .appx in release/  (on Windows)
npx cap sync android && cd android && ./gradlew assembleDebug   # Android APK (needs JDK 21 + Android SDK)
```

## Tests

```bash
npm run build && npm run preview   # terminal 1
npm run test:e2e                   # terminal 2: editors (20 checks)
npm run test:tools                 # all tools on real files (59 checks; needs ffmpeg, ImageMagick, poppler, Pillow)
```

## Known limits

- **PDF editing** adds content on top of the page. Existing text can be covered with white-out but not retyped in place.
  "Recommended" and "extreme" compression turn pages into images; use OCR afterwards to make them searchable again.
- **Office → PDF** renders the document's layout as images with an invisible text layer, so text stays searchable.
  Complex Word and PowerPoint layouts (text boxes, SmartArt, charts) are simplified.
- **RAW photos** use the full-size preview the camera stores inside the file; there is no RAW development.
- **Video** runs on the device's CPU through WebAssembly. Long or 4K videos work, but slowly.
- **OCR** ships with English. More languages can be added by including more Tesseract language files.
- **Old binary formats** (.doc, .ppt, .xls) open as text or data only. Save them as .docx, .pptx or .xlsx for full support.
