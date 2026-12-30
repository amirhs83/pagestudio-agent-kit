# AGENTS.md — Instructions for AI Coding Agents

This repository (**PageStudio + AI Page Reconstructor Kit**) is a **100% local-first, zero-external-AI-API** document & magazine layout engine that produces:
1. **Print-grade vector PDFs** (embedded fonts, selectable text, exact mm trim sizes)
2. **Adobe Illustrator-ready layered `.svg` files** (named layers, pure vector paths, editable `<text>`/`<tspan>`, lossless images + bundled `.ttf` fonts)
3. **Editable `.pagesstudio` projects** (re-openable in the included React visual editor)

---

## How Any Agent Should Use This Repo

### 1. Read the Master Prompt First
Whenever the user asks you to reconstruct a PDF page, convert a scanned/designed page into an editable Illustrator/PDF file, or redesign content from a PDF into a magazine spread, **read and follow** [`page_reconstructor/AI_MASTER_PROMPT.md`](page_reconstructor/AI_MASTER_PROMPT.md).

### 2. Local Environment Setup (One-Time)
- **Windows (PowerShell)**:
  ```powershell
  python -m venv backend\.venv
  backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
  cd frontend; npm.cmd install; cd ..
  ```
- **macOS / Linux**:
  ```bash
  ./setup.sh
  ```
  *(Or manually: `python3 -m venv backend/.venv && backend/.venv/bin/python -m pip install -r backend/requirements.txt && npm --prefix frontend install`)*

> **Note (Windows PowerShell):** Use `npm.cmd` instead of `npm` if PowerShell execution policy blocks `npm.ps1`. Use `backend\.venv\Scripts\python.exe` for Python commands.

### 3. Core Zero-Token CLI Tools (`page_reconstructor/`)
- **Analyze a PDF page (`0` LLM tokens)**:
  ```bash
  # Windows: backend\.venv\Scripts\python.exe ...
  # Unix:    backend/.venv/bin/python ...
  <PY> page_reconstructor/analyze_page.py --pdf "<PDF_PATH>" --page <N> --out "page_reconstructor/work/p<N>"
  ```
- **Render `page_spec.json` → HD PDF + Illustrator `.svg` + `.pagesstudio` + visual diff (`0` LLM tokens with `--auto-fit`)**:
  ```bash
  <PY> page_reconstructor/render_page.py --spec "page_reconstructor/work/p<N>/page_spec.json" --work "page_reconstructor/work/p<N>" --out "outputs" --auto-fit
  ```

### 4. Key Codebase Modules
- `backend/app/pdf_exporter.py` — Deterministic local Chromium/Playwright vector PDF exporter with per-element SVG ID namespacing & embedded TrueType/WOFF2 fonts.
- `backend/app/svg_exporter.py` — Zero-token Adobe Illustrator layered `.svg` & `.zip` exporter (measures exact wrapped text lines & inline styles in headless Chromium via DOM Range API, embeds pure SVG paths and lossless images, bundles used `.ttf` fonts).
- `backend/app/fonts_service.py` — Manages bundled offline SIL-OFL fonts (`Source Sans 3`, `Jost`, `Source Serif 4`, `Vazirmatn`, `Inter`) + OS/2 embedding license inspection.
- `backend/app/importer.py` — Local PyMuPDF / DOCX / Image / TXT / Tesseract OCR importer.
- `frontend/` — Full 5-pane React 19 + TypeScript + Vite + Zustand visual document editor (Persian RTL & English LTR, Light & Dark themes, Export PDF + Export Illustrator SVG).

### 5. Mandatory Verification Before Finishing
- Run automated tests:
  ```bash
  node scripts/run-tests.mjs
  ```
- For any layout/reconstruction task, **always visually inspect** the rendered output PNGs (both PDF and SVG previews) and never accept overlapping text, clipped boxes, or generic AI-dashboard filler.
