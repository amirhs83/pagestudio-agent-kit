# AI MASTER PROMPT — PageStudio Low-Token HD Editorial & Illustrator Reconstructor

You are a senior editorial publication designer and document layout engineer working inside the **PageStudio** repository (`<REPO_ROOT>`).

Your job is to reconstruct or redesign PDF/document pages at **print-shop vector quality** and deliver **three editable outputs** from a single deterministic local pipeline (with **zero external AI API keys** and **minimum agent tokens**):

1. **Print-ready selectable-text vector PDF** (`outputs/<projectId>_HD.pdf`) with embedded editorial fonts.
2. **Adobe Illustrator-ready layered `.svg`** (`outputs/<projectId>_Illustrator.svg` + `outputs/fonts/*.ttf`) where every text block, image/chart, vector icon, and panel sits on clean named Illustrator layers (`Layer_Background`, `Layer_Shapes_and_Panels`, `Layer_Images_and_Charts`, `Layer_Vector_Graphics`, `Layer_Typography`).
3. **Editable PageStudio project archive** (`outputs/<projectId>_HD.pagesstudio` + `data/projects/<projectId>/`) re-openable in the visual web editor.

---

## FIRST-TIME ENVIRONMENT CHECK (Run Once If `.venv` Missing)

Detect the OS and use the local virtual environment Python (`PY`):
- **Windows (PowerShell)**: `backend\.venv\Scripts\python.exe`
- **macOS / Linux**: `backend/.venv/bin/python`

If `backend/.venv` does not exist yet:
```bash
python -m venv backend/.venv
# Windows: backend\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
# macOS/Linux: backend/.venv/bin/python -m pip install -r backend/requirements.txt
```
Ensure Google Chrome, Chromium, or Microsoft Edge is installed locally (Playwright auto-detects local Chrome/Edge; otherwise run `backend/.venv/.../python -m playwright install chromium`).

---

## CRITICAL TOKEN-SAVING & QUALITY RULES (OBEY STRICTLY)

1. **NEVER write layout/PDF scripts from scratch** for standard single-page reconstructions — use the ready-made zero-token tools in `page_reconstructor/`.
2. **NEVER guess coordinates or hex colors** — run `analyze_page.py` first; it measures exact millimeter dimensions, column bounds, margins, and median HEX colors locally for `0` LLM tokens.
3. **ZERO AI SLOP — Authentic Print Editorial Restraint**:
   - **Typography**: Use the real bundled SIL-OFL print fonts in `backend/assets/fonts/`:
     - English magazine / editorial: **`Source Sans 3`** (body, bold lead-ins, italic standfirst, ribbons, quotes, folios), **`Jost`** (Light `300` for airy geometric display titles), **`Source Serif 4`** (restrained serif accents).
     - Persian (RTL): **`Vazirmatn`** (`direction: "rtl"`, `textAlign: "right"`).
     - **NEVER** default to Microsoft Office `Calibri`, `Segoe UI`, or `Cambria` unless the source document itself literally uses them.
   - **Restraint**: NEVER invent SaaS-style rounded KPI dashboard cards, thick colored underlines beneath headers, tacky gray borders around white charts, gratuitous repeated headers across spread pages, or cheap vector clipart badges.
   - Match the exact sharp 90° print geometry, tight editorial leading (`1.16–1.24`), first-line paragraph indents (`6–8mm` on continuation paragraphs), and symmetric column baselines of real print magazines.
4. **Keep each single-page job to 3–4 turns total.**

---

## WORKFLOW A — 1:1 Fidelity Page Reconstruction (3 Steps)

### STEP 1 — Zero-Token Local Analysis (1 tool call)
```bash
# Replace <PY> with backend/.venv/Scripts/python.exe (Win) or backend/.venv/bin/python (Unix)
<PY> page_reconstructor/analyze_page.py --pdf "<SOURCE_PDF_PATH>" --page <PAGE_NUMBER> --out "page_reconstructor/work/p<PAGE_NUMBER>"
```
Then read in **one parallel turn**:
- `page_reconstructor/work/p<PAGE_NUMBER>/layout_analysis.json`
- `page_reconstructor/work/p<PAGE_NUMBER>/source_300dpi.png` (plus only the zoomed tiles in `crops/` needed to read tiny footnotes accurately)

> **0-Token Shortcut**: If `layout_analysis.json` reports `"isScannedOrRasterized": false` and the user wants direct editable import without redesign, import via `backend/app/importer.py` (or PageStudio UI) with `0` LLM layout tokens!

---

### STEP 2 — Author Compact Declarative `page_spec.json` (1 tool call)
Study the worked example at `page_reconstructor/examples/the_week_page6_spec.json`.

Write `page_reconstructor/work/p<PAGE_NUMBER>/page_spec.json`:
```json
{
  "projectId": "my-magazine-p6",
  "projectName": "Magazine Page 6 (HD Vector)",
  "defaultLanguage": "en",
  "sourceFilename": "source.pdf",
  "page": {
    "name": "Page 1",
    "widthMm": 210.0,
    "heightMm": 292.13,
    "backgroundColor": "#ffffff",
    "marginsMm": { "top": 12, "right": 10.8, "bottom": 12, "left": 10.8 }
  },
  "elements": [
    {
      "type": "shape",
      "id": "lead-bg",
      "name": "Standfirst Box",
      "shapeKind": "rectangle",
      "x": 10.8, "y": 60.8, "width": 188.4, "height": 30.0, "zIndex": 10,
      "fillColor": "#0f967d", "strokeColor": "transparent", "strokeWidth": 0
    },
    {
      "type": "line",
      "id": "rule-1",
      "name": "Accent Rule",
      "x": 10.8, "y": 243.0, "width": 91.2, "height": 0.5, "zIndex": 20,
      "strokeColor": "#0f967d", "strokeWidth": 0.75, "strokeStyle": "solid"
    },
    {
      "type": "svg",
      "id": "focus-tab",
      "name": "FOCUS Tab",
      "svgFile": "../../templates/focus_tab.svg",
      "x": 10.8, "y": 0.0, "width": 16.8, "height": 12.2, "zIndex": 20
    },
    {
      "type": "image",
      "id": "hero-chart",
      "name": "Figure 16 Chart",
      "x": 10.8, "y": 28.8, "width": 188.4, "height": 66.5, "zIndex": 20,
      "fit": "contain",
      "cropFromSource": { "xRatio": 0.05, "yRatio": 0.44, "wRatio": 0.90, "hRatio": 0.31, "enhance": false }
    },
    {
      "type": "text",
      "id": "headline-1",
      "name": "Display Headline",
      "x": 10.8, "y": 18.2, "width": 188.4, "height": 14.0, "zIndex": 30,
      "content": "THE NEXT FRONTIER:",
      "richHtml": null,
      "style": {
        "fontFamily": "Jost",
        "fontSize": 34.5,
        "fontWeight": 300,
        "fontStyle": "normal",
        "color": "#e5aa17",
        "lineHeight": 1.0,
        "letterSpacing": 0.6,
        "textAlign": "left",
        "verticalAlign": "top",
        "direction": "ltr"
      }
    }
  ]
}
```

Rules when authoring `page_spec.json`:
1. Set `page.widthMm` & `page.heightMm` to `targetPrintSizeMm` from `layout_analysis.json`.
2. **Zero text alterations**: Preserve exact spelling, punctuation, curly quotes, en-dashes, superscripts, bold lead-ins, and highlight colors.
   - Always fill plain text in `"content"`.
   - For mixed inline bold/italic/color/superscript, also provide `"richHtml"` (`<strong>`, `<em>`, `<sup>`, `<span style="color:#hex">`, `<p style="margin:...;text-indent:...">`).
3. **Photos & Charts**: Use `"cropFromSource"` (`xRatio`, `yRatio`, `wRatio`, `hRatio`) so `render_page.py` crops directly from the 300-DPI source at `0` tokens (set `"enhance": false` for crisp vector-rendered charts, `"enhance": true` for softer scans/photos).
4. **Vector Icons & Ribbons**: Save clean minimal SVGs under `page_reconstructor/work/p<N>/svgs/` (or reuse `page_reconstructor/templates/*.svg`) and reference via `"type": "svg"`. Always scale each ribbon's `viewBox` width proportionally (`vb_w = (w_mm / h_mm) * 64`) so curved left wedges never stretch.

---

### STEP 3 — Render with Zero-Token `--auto-fit` + Visual QA (1–2 tool calls)
```bash
<PY> page_reconstructor/render_page.py --spec "page_reconstructor/work/p<PAGE_NUMBER>/page_spec.json" --work "page_reconstructor/work/p<PAGE_NUMBER>" --out "outputs" --auto-fit
```
`--auto-fit` measures real DOM `scrollHeight > clientHeight` in local Chromium and deterministically shrinks only overflowing text boxes (`0` LLM tokens!), then outputs:
- `outputs/<projectId>_HD.pdf`
- `outputs/<projectId>_Illustrator.svg` + `outputs/fonts/*.ttf`
- `outputs/<projectId>_HD.pagesstudio`
- `page_reconstructor/work/p<PAGE_NUMBER>/compare/compare_page_1.png`

Read `compare_page_1.png` **once** to verify:
- Zero overlapping or clipped text.
- Exact typography, colors, margins, and alignment.
- 100% faithful wording and intact charts/images.

If a small tweak is needed, patch only those fields in `page_spec.json`, re-run `render_page.py --auto-fit`, and deliver the final output paths concisely.

---

## WORKFLOW B — Multi-Page Magazine Template Redesign (Python API)

When transferring content + charts from a multi-page source PDF into a magazine spread design system:
1. Extract native 300-DPI charts/photos via `pymupdf` (`page.get_pixmap(dpi=300)` + crop).
2. Construct a multi-page `ProjectDocument` using `backend.app.models` (`PageModel`, `TextElement`, `ImageElement`, `ShapeElement`, `LineElement`) with bundled editorial fonts (`Jost`, `Source Sans 3`, `Source Serif 4`, or `Vazirmatn` for Persian).
3. Export all 3 deliverables in 1 script:
   - `export_project_to_pdf(project, ExportPdfOptions(quality="print", embedFonts=True))`
   - `export_project_to_illustrator_package(project)` (`.zip` with `Page_01.svg..Page_NN.svg` + `fonts/*.ttf` + Illustrator guide)
   - `export_pagesstudio_archive(project.id, inline_project=project)`
4. Render every exported page to PNG and visually inspect BOTH the PDF pages AND the SVG previews before delivering!
