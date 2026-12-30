# PageStudio — Architecture & Dependency Documentation

## 1. High-Level Architecture

PageStudio separates the **Document Data Model**, **Interactive Visual Editor**, **Local Processing Engine**, and **Deterministic PDF Renderer** into clean, decoupled modules with zero external AI or cloud dependencies.

```
┌────────────────────────────────────────────────────────────────────┐
│  Frontend Studio (React 19 + TypeScript + Vite + Tailwind + Zustand)│
│  ├─ Dashboard (local projects, .pagesstudio import, capabilities)  │
│  ├─ 5-Area Workspace (Toolbar, Pages/Layers/Issues, Canvas, Props) │
│  ├─ Millimeter-accurate DOM/CSS Canvas (zoom-invariant 96 DPI)     │
│  ├─ PDF.js Original Source Inspector                               │
│  └─ IndexedDB Offline Cache + Crash Recovery Snapshot              │
└───────────────────────────────┬────────────────────────────────────┘
                                │ Local HTTP (/api/*)
┌───────────────────────────────▼────────────────────────────────────┐
│  Local Document Backend (Python 3.11 + FastAPI + Uvicorn)          │
│  ├─ Capabilities Detector (PyMuPDF, Word/LibreOffice, Chrome, OCR) │
│  ├─ Import & Editable Reconstruction Engine (importer.py)          │
│  │   ├─ PDF: PyMuPDF text/images/tables/vectors + hybrid bg strip  │
│  │   ├─ DOCX: MS Word COM -> LibreOffice -> Native python-docx     │
│  │   ├─ Images: Lossless Pillow multi-page composer + DPI check    │
│  │   ├─ TXT: Encoding & RTL auto-detection + deterministic flow    │
│  │   └─ Scanned: Local Tesseract OCR (when available) + Region API │
│  ├─ Font Inspector (fontTools: OS/2 fsType license + Persian cmap) │
│  ├─ Deterministic PDF Exporter (Playwright + Local Chrome + pypdf) │
│  ├─ Visual Comparison & QA Verifier (PyMuPDF + Pillow + NumPy)     │
│  └─ Project Disk Storage & .pagesstudio ZIP Archive Manager        │
└────────────────────────────────────────────────────────────────────┘
```

---

## 2. Canonical Document Model & Separation of Concerns

All geometry uses **millimeters (mm)** for page and object coordinates (`x`, `y`, `width`, `height`, `margins`, `bleed`, `safeArea`) and **points (pt)** for typography (`fontSize`, `strokeWidth`, `letterSpacing`, `paragraphSpacing`).

Four representations are strictly separated and never overwrite one another:

1. **Original Source (`source/<asset_id>_<filename>`)**: Stored verbatim with SHA-256 checksum; never mutated.
2. **Editable Document Model (`project.json`)**: Structured pages containing independent typed objects (`text`, `image`, `image-region`, `shape`, `line`, `background`), fonts, assets, and import diagnostics.
3. **Rendered Editor Pages**: Rendered live in the browser at exact `96 / 25.4 px/mm` scaled cleanly via CSS `transform: scale(zoom)` so typography wrapping and overflow detection are zoom-invariant and match Chromium PDF output.
4. **Exported PDF**: Generated non-destructively from the current editable model via Chromium `@page` print CSS and verified immediately via PyMuPDF.

---

## 3. Hybrid Reconstruction & Fidelity Strategy

- **PDF Text & Graphics Separation**: Extracted text blocks and extracted images are removed from a cloned temporary PDF page using PyMuPDF content-stream redactions with `fill=False` (`PDF_REDACT_IMAGE_REMOVE`, `PDF_REDACT_LINE_ART_NONE`). This prevents white boxes and preserves complex vector illustrations in a clean transparent background layer when needed.
- **Honest Editability Guarantee**:
  - Recognizable text spans become independent `TextElement`s with original font metadata (`originalFont`, `missingFont`), inferred alignment, RTL/LTR direction, line height, and hyperlinks.
  - Embedded raster images are extracted directly from PDF XRefs (reconstructing SMask alpha channels into PNG) without lossy recompression.
  - Scanned pages without selectable text are explicitly labeled `scanned-fallback` with `isFlattened=true` background layers. If local Tesseract is installed, OCR blocks include `ocrConfidence` and `needsReview` flags. Users can also extract and replace any visual area using the **Region Extract** tool (`/api/projects/{id}/extract-region`), optionally repairing the underlying background with OpenCV Telea inpainting.

---

## 4. Native `.pagesstudio` Project Format

A `.pagesstudio` file is a standard ZIP container with the following structure:

```text
project.pagesstudio (ZIP)
├─ manifest.json          # Format version, project ID, export timestamp, counts
├─ project.json           # Complete editable ProjectDocument schema
├─ assets/                # Extracted/uploaded images, hybrid backgrounds, custom fonts
└─ source/                # Untouched copy of the original imported file
```

---

## 5. Open-Source Dependency Inventory

### Backend (`backend/requirements.txt`)
| Package | License | Purpose |
|---|---|---|
| `fastapi` & `uvicorn` | MIT / BSD | Local REST API & static production server |
| `pydantic` | MIT | Strict document schema validation |
| `pymupdf` | AGPL / OSS | PDF geometry, text/image/table/vector extraction & PDF verification |
| `pypdf` | BSD-3 | PDF metadata writing |
| `python-docx` | MIT | Native DOCX structural parsing (when Word/LibreOffice are absent) |
| `pillow` | HPND | Lossless image inspection, cropping, alpha handling, visual diffing |
| `opencv-python` | Apache-2.0 | Non-destructive Telea background inpainting for extracted regions |
| `fonttools` | MIT | TTF/OTF/WOFF2 metadata, Persian glyph cmap & OS/2 `fsType` license check |
| `playwright` | Apache-2.0 | Drives locally installed Chromium/Chrome/Edge for deterministic PDF export |
| `numpy` | BSD-3 | Pixel-level visual diff RMSE calculation |
| `pytest` & `httpx` | MIT / BSD | Automated API, import/export, and visual regression testing |

### Frontend (`frontend/package.json`)
| Package | License | Purpose |
|---|---|---|
| `react` & `react-dom` | MIT | Declarative UI & interactive canvas |
| `typescript` & `vite` | Apache-2.0 / MIT | Type safety & fast bundling |
| `tailwindcss` | MIT | Design tokens, RTL logical styling, Light/Dark themes |
| `zustand` | MIT | Fast document store & Undo/Redo history |
| `lucide-react` | ISC | Crisp desktop iconography |
| `pdfjs-dist` | Apache-2.0 | Browser-native untouched source PDF inspector |
| `jszip` | MIT | Client-side `.pagesstudio` ZIP archive fallback |
| `@fontsource/vazirmatn` | SIL OFL 1.1 | Bundled offline Persian/Latin font |
| `@fontsource/inter` | SIL OFL 1.1 | Bundled offline Latin UI/document font |
| `vitest` & Testing Library | MIT | Frontend automated test suite |

---

## 6. Known Local Environment Notes & Fallbacks

- **DOCX Rendering**: If Microsoft Word (Windows COM) or LibreOffice (`soffice`) is installed, PageStudio automatically delegates DOCX→PDF layout to them before structural reconstruction. If neither is installed, PageStudio uses its built-in `python-docx` structural paginator and explicitly informs the user in the import report that pagination may vary slightly from Word.
- **Scanned Page OCR**: PageStudio never calls cloud OCR APIs. If local Tesseract OCR (and its `fas` Persian model) is not installed on the host machine, scanned pages remain transparently marked as fixed backgrounds and can be edited via text overlays and the Region Extract & Replace tool.
