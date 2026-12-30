"""Zero-token JSON Spec -> Editable PageStudio Project + Vector HD PDF + Auto-Fit Engine.

Usage:
    backend\\.venv\\Scripts\\python.exe page_reconstructor\\render_page.py --spec "<page_spec.json>" --work "<work_dir>" --auto-fit

Features:
1. Reads a compact declarative `page_spec.json` (which even weak/cheap AI models generate cleanly).
2. Supports:
   - Text elements with full typography + `richHtml` inline formatting (bold, italic, superscripts, highlights)
   - Vector shapes (`rectangle`, `rounded-rect`, `ellipse`) & lines (`solid`, `dashed`, `dotted`)
   - Pure vector SVG graphics (`svgFile` relative to spec/work_dir -> embedded inline as true vector PDF paths!)
   - Lossless cropped images directly from the high-res source page (`cropFromSource: {xRatio, yRatio, wRatio, hRatio}`)
     with optional OpenCV super-clean sharpening/upscaling — so complex photos need 0 SVG tokens!
3. `--auto-fit` (ZERO LLM TOKENS!):
   Launches local Chromium once to measure real DOM `scrollHeight > clientHeight` on every text box
   and deterministically scales down `fontSize` (in tiny 0.15pt steps) ONLY on overflowing boxes until
   overflow = 0! Eliminates expensive visual retry loops!
4. Saves the result directly into PageStudio (`data/projects/<projectId>/`), exports `<name>_HD.pdf`,
   exports `<name>_HD.pagesstudio`, and generates `compare_page_1.png` + `render_report.json`.
"""
from __future__ import annotations

import argparse
import io
import json
import shutil
import sys
import tempfile
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.app.capabilities import find_chromium_executable
from backend.app.fonts_service import build_bundled_font_css, get_bundled_fonts
from backend.app.models import (
    AssetRecord,
    ExportPdfOptions,
    ImageElement,
    ImportReport,
    LineElement,
    PageMargins,
    PageModel,
    ProjectDocument,
    ShapeElement,
    SourceElementMeta,
    SourceFileInfo,
    TextElement,
    TextStyle,
)
from backend.app.pdf_exporter import build_export_html, export_project_to_pdf
from backend.app.svg_exporter import (
    collect_used_editorial_font_files,
    export_project_to_illustrator_svgs,
)
from backend.app.storage import (
    compute_sha256,
    delete_project_dir,
    export_pagesstudio_archive,
    save_asset_bytes,
    save_project_document,
    utc_now_iso,
)
from backend.app.verifier import compare_pdfs_visually


def _crop_source_image_hq(
    source_png_path: Path,
    crop_cfg: dict[str, Any],
) -> tuple[bytes, int, int]:
    """Crop a raster region from the 300-DPI source image and gently upscale/sharpen cleanly."""
    pil = Image.open(source_png_path).convert("RGB")
    w, h = pil.size
    x0 = max(0, int(round(float(crop_cfg["xRatio"]) * w)))
    y0 = max(0, int(round(float(crop_cfg["yRatio"]) * h)))
    x1 = min(w, int(round((float(crop_cfg["xRatio"]) + float(crop_cfg["wRatio"])) * w)))
    y1 = min(h, int(round((float(crop_cfg["yRatio"]) + float(crop_cfg["hRatio"])) * h)))
    cropped = pil.crop((x0, y0, max(x0 + 4, x1), max(y0 + 4, y1)))

    if crop_cfg.get("enhance", True):
        # Clean 2x cubic upscale + mild unsharp mask for crisp print reproduction
        arr = np.asarray(cropped)
        up = cv2.resize(arr, (cropped.width * 2, cropped.height * 2), interpolation=cv2.INTER_CUBIC)
        blur = cv2.GaussianBlur(up, (0, 0), 1.0)
        sharp = cv2.addWeighted(up, 1.35, blur, -0.35, 0)
        cropped = Image.fromarray(np.clip(sharp, 0, 255).astype(np.uint8))

    buf = io.BytesIO()
    cropped.save(buf, format="PNG")
    return buf.getvalue(), cropped.width, cropped.height


def _measure_dom_overflows(project: ProjectDocument) -> list[dict[str, Any]]:
    """Render current project HTML in headless Chromium and measure real pixel overflow of every TextElement."""
    from playwright.sync_api import sync_playwright

    page_model = project.pages[0]
    text_ids = {el.id for el in page_model.elements if isinstance(el, TextElement)}
    if not text_ids:
        return []

    doc_html, _ = build_export_html(
        project,
        [(0, page_model)],
        ExportPdfOptions(quality="high", embedFonts=True),
        {},
    )
    # Tag each element div with data-ps-id for exact DOM measurement
    # Inject lightweight id markers via matching exact left/top/width/height + z-index or re-render clean measurement page
    measure_divs: list[str] = []
    for el in page_model.elements:
        if not isinstance(el, TextElement) or not el.visible:
            continue
        st = el.style
        inner = el.richHtml if el.richHtml else "".join(
            f'<p style="margin:0 0 {st.paragraphSpacing if i < len(el.content.split(chr(10))) - 1 else 0}pt 0;text-indent:{st.textIndent}mm;white-space:pre-wrap;">{ln or "&nbsp;"}</p>'
            for i, ln in enumerate(el.content.split("\n"))
        )
        measure_divs.append(
            f'<div data-tid="{el.id}" dir="{st.direction}" style="position:absolute;left:{el.x}mm;top:{el.y}mm;'
            f"width:{el.width}mm;height:{el.height}mm;box-sizing:border-box;overflow:hidden;"
            f"font-family:'{st.fontFamily}','Vazirmatn','Inter','Tahoma',sans-serif;"
            f"font-size:{st.fontSize}pt;font-weight:{st.fontWeight};font-style:{st.fontStyle};"
            f"line-height:{st.lineHeight};letter-spacing:{st.letterSpacing}pt;word-spacing:{st.wordSpacing}pt;"
            f"text-align:{st.textAlign};padding:{st.paddingTop}mm {st.paddingRight}mm {st.paddingBottom}mm {st.paddingLeft}mm;"
            f'word-break:break-word;overflow-wrap:break-word;">'
            f'<div style="margin:0;text-indent:{st.textIndent}mm;white-space:pre-wrap;">{inner}</div></div>'
        )

    fonts_css = build_bundled_font_css("")
    probe_html = f"""<!doctype html><html><head><meta charset="utf-8"><style>
{fonts_css}
* {{ box-sizing: border-box; }}
html, body {{ margin: 0; padding: 0; width: {page_model.width}mm; height: {page_model.height}mm; position: relative; }}
</style></head><body>{"".join(measure_divs)}</body></html>"""

    chrome_path = find_chromium_executable()
    with tempfile.TemporaryDirectory() as td:
        hp = Path(td) / "probe.html"
        hp.write_text(probe_html, encoding="utf-8")
        with sync_playwright() as p:
            kwargs: dict[str, Any] = {"headless": True, "args": ["--disable-gpu", "--no-sandbox"]}
            if chrome_path:
                kwargs["executable_path"] = chrome_path
            browser = p.chromium.launch(**kwargs)
            try:
                pg = browser.new_page(viewport={"width": 1200, "height": 1600})
                pg.goto(hp.as_uri(), wait_until="networkidle")
                pg.evaluate("() => document.fonts.ready")
                results = pg.evaluate(
                    """() => Array.from(document.querySelectorAll('[data-tid]')).map(el => ({
                        id: el.getAttribute('data-tid'),
                        clientH: el.clientHeight,
                        scrollH: el.scrollHeight,
                        overflowPx: el.scrollHeight - el.clientHeight
                    }))"""
                )
                return [r for r in results if r["overflowPx"] > 2]
            finally:
                browser.close()


def auto_fit_overflowing_text(project: ProjectDocument, max_passes: int = 8) -> list[dict[str, Any]]:
    """Deterministically shrink fontSize by small steps ONLY on overflowing text boxes (0 LLM tokens!)."""
    adjustments: list[dict[str, Any]] = []
    page = project.pages[0]
    el_map = {el.id: el for el in page.elements if isinstance(el, TextElement)}

    for _ in range(max_passes):
        overflows = _measure_dom_overflows(project)
        if not overflows:
            break
        changed = False
        for ov in overflows:
            el = el_map.get(ov["id"])
            if not el or el.style.fontSize <= 5.5:
                continue
            ratio = ov["clientH"] / max(1, ov["scrollH"])
            # Gentle deterministic step proportional to overflow severity
            step = max(0.15, min(0.8, el.style.fontSize * (1.0 - ratio) * 0.55))
            old_sz = el.style.fontSize
            el.style.fontSize = round(max(5.5, old_sz - step), 2)
            adjustments.append(
                {
                    "id": el.id,
                    "name": el.name,
                    "oldFontSize": old_sz,
                    "newFontSize": el.style.fontSize,
                    "overflowPx": ov["overflowPx"],
                }
            )
            changed = True
        if not changed:
            break
    return adjustments


def render_from_spec(
    spec_path: Path,
    work_dir: Path,
    out_dir: Path,
    auto_fit: bool = True,
) -> dict[str, Any]:
    spec = json.loads(spec_path.read_text(encoding="utf-8"))
    project_id = spec["projectId"]
    project_name = spec["projectName"]
    page_cfg = spec["page"]
    w_mm = float(page_cfg["widthMm"])
    h_mm = float(page_cfg["heightMm"])

    delete_project_dir(project_id)
    now = utc_now_iso()
    assets: dict[str, AssetRecord] = {}

    # Preserve untouched single-page source PDF & original preview if present in work_dir
    src_pdf_path = work_dir / "source_page.pdf"
    src_png_path = work_dir / "source_300dpi.png"
    source_info = None
    preview_asset_id = None

    if src_pdf_path.exists():
        raw_pdf = src_pdf_path.read_bytes()
        src_asset, _ = save_asset_bytes(
            project_id,
            raw_pdf,
            f"{project_id}_original.pdf",
            kind="source-document",
            mime_type="application/pdf",
        )
        assets[src_asset.id] = src_asset
        source_info = SourceFileInfo(
            filename=src_asset.filename,
            mimeType="application/pdf",
            sizeBytes=len(raw_pdf),
            sha256=compute_sha256(raw_pdf),
            assetId=src_asset.id,
        )

    if src_png_path.exists():
        pil_prev = Image.open(src_png_path)
        prev_bytes = src_png_path.read_bytes()
        prev_asset, _ = save_asset_bytes(
            project_id,
            prev_bytes,
            "original_preview.png",
            kind="source-preview",
            mime_type="image/png",
            width=pil_prev.width,
            height=pil_prev.height,
        )
        assets[prev_asset.id] = prev_asset
        preview_asset_id = prev_asset.id

    page_id = page_cfg.get("id", f"page-{project_id}")
    elements: list[Any] = []

    for idx, item in enumerate(spec.get("elements", [])):
        etype = item["type"]
        eid = item.get("id", f"el-{idx + 1}")
        name = item.get("name", f"Element {idx + 1}")
        z = int(item.get("zIndex", 10 + idx))

        if etype == "shape":
            elements.append(
                ShapeElement(
                    id=eid,
                    pageId=page_id,
                    name=name,
                    shapeKind=item.get("shapeKind", "rectangle"),
                    x=float(item["x"]),
                    y=float(item["y"]),
                    width=float(item["width"]),
                    height=float(item["height"]),
                    rotation=float(item.get("rotation", 0)),
                    zIndex=z,
                    opacity=float(item.get("opacity", 1.0)),
                    fillColor=item.get("fillColor", "transparent"),
                    strokeColor=item.get("strokeColor", "transparent"),
                    strokeWidth=float(item.get("strokeWidth", 0)),
                    borderRadius=float(item.get("borderRadius", 0)),
                    sourceMeta=SourceElementMeta(origin="user"),
                )
            )
        elif etype == "line":
            elements.append(
                LineElement(
                    id=eid,
                    pageId=page_id,
                    name=name,
                    x=float(item["x"]),
                    y=float(item["y"]),
                    width=float(item["width"]),
                    height=float(item["height"]),
                    rotation=float(item.get("rotation", 0)),
                    zIndex=z,
                    opacity=float(item.get("opacity", 1.0)),
                    strokeColor=item.get("strokeColor", "#111827"),
                    strokeWidth=float(item.get("strokeWidth", 1.0)),
                    strokeStyle=item.get("strokeStyle", "solid"),
                    sourceMeta=SourceElementMeta(origin="user"),
                )
            )
        elif etype == "text":
            st_raw = item.get("style", {})
            style = TextStyle(
                fontFamily=st_raw.get("fontFamily", "Calibri"),
                fontSize=float(st_raw.get("fontSize", 9.0)),
                fontWeight=int(st_raw.get("fontWeight", 400)),
                fontStyle=st_raw.get("fontStyle", "normal"),
                textDecoration=st_raw.get("textDecoration", "none"),
                color=st_raw.get("color", "#1f2937"),
                backgroundColor=st_raw.get("backgroundColor", "transparent"),
                lineHeight=float(st_raw.get("lineHeight", 1.2)),
                letterSpacing=float(st_raw.get("letterSpacing", 0.0)),
                wordSpacing=float(st_raw.get("wordSpacing", 0.0)),
                paragraphSpacing=float(st_raw.get("paragraphSpacing", 0.0)),
                textAlign=st_raw.get("textAlign", "left"),
                direction=st_raw.get("direction", "ltr"),
                verticalAlign=st_raw.get("verticalAlign", "top"),
                textIndent=float(st_raw.get("textIndent", 0.0)),
                paddingTop=float(st_raw.get("paddingTop", 0.0)),
                paddingRight=float(st_raw.get("paddingRight", 0.0)),
                paddingBottom=float(st_raw.get("paddingBottom", 0.0)),
                paddingLeft=float(st_raw.get("paddingLeft", 0.0)),
            )
            elements.append(
                TextElement(
                    id=eid,
                    pageId=page_id,
                    name=name,
                    x=float(item["x"]),
                    y=float(item["y"]),
                    width=float(item["width"]),
                    height=float(item["height"]),
                    rotation=float(item.get("rotation", 0)),
                    zIndex=z,
                    opacity=float(item.get("opacity", 1.0)),
                    content=item.get("content", ""),
                    richHtml=item.get("richHtml"),
                    hyperlink=item.get("hyperlink"),
                    style=style,
                    sourceMeta=SourceElementMeta(origin="user"),
                )
            )
        elif etype in ("svg", "image"):
            asset_rec: AssetRecord | None = None
            if "svgInline" in item:
                svg_bytes = item["svgInline"].encode("utf-8")
                asset_rec, _ = save_asset_bytes(
                    project_id,
                    svg_bytes,
                    f"{eid}.svg",
                    kind="image",
                    mime_type="image/svg+xml",
                    width=int(item.get("naturalWidth", 400)),
                    height=int(item.get("naturalHeight", 100)),
                )
            elif "svgFile" in item:
                # Resolve relative to spec dir, work_dir, or templates dir
                rel = Path(item["svgFile"])
                candidates = [
                    rel,
                    spec_path.parent / rel,
                    work_dir / rel,
                    Path(__file__).resolve().parent / "templates" / rel,
                ]
                fp = next((c for c in candidates if c.exists()), None)
                if not fp:
                    raise FileNotFoundError(f"SVG file not found: {item['svgFile']}")
                asset_rec, _ = save_asset_bytes(
                    project_id,
                    fp.read_bytes(),
                    fp.name,
                    kind="image",
                    mime_type="image/svg+xml",
                    width=int(item.get("naturalWidth", 400)),
                    height=int(item.get("naturalHeight", 100)),
                )
            elif "cropFromSource" in item:
                if not src_png_path.exists():
                    raise FileNotFoundError(f"cropFromSource requires {src_png_path}")
                png_bytes, cw, ch = _crop_source_image_hq(src_png_path, item["cropFromSource"])
                asset_rec, _ = save_asset_bytes(
                    project_id,
                    png_bytes,
                    f"{eid}_crop.png",
                    kind="image",
                    mime_type="image/png",
                    width=cw,
                    height=ch,
                )
            elif "imageFile" in item:
                fp = Path(item["imageFile"])
                if not fp.is_absolute():
                    fp = spec_path.parent / fp
                pil_im = Image.open(fp)
                asset_rec, _ = save_asset_bytes(
                    project_id,
                    fp.read_bytes(),
                    fp.name,
                    kind="image",
                    width=pil_im.width,
                    height=pil_im.height,
                )

            if asset_rec is not None:
                assets[asset_rec.id] = asset_rec
                elements.append(
                    ImageElement(
                        id=eid,
                        pageId=page_id,
                        name=name,
                        x=float(item["x"]),
                        y=float(item["y"]),
                        width=float(item["width"]),
                        height=float(item["height"]),
                        rotation=float(item.get("rotation", 0)),
                        zIndex=z,
                        opacity=float(item.get("opacity", 1.0)),
                        assetId=asset_rec.id,
                        originalAssetId=asset_rec.id,
                        fit=item.get("fit", "fill"),
                        naturalWidth=asset_rec.width or 400,
                        naturalHeight=asset_rec.height or 100,
                        borderRadius=float(item.get("borderRadius", 0)),
                        sourceMeta=SourceElementMeta(origin="user"),
                    )
                )

    margins_cfg = page_cfg.get("marginsMm", {"top": 12, "right": 10, "bottom": 12, "left": 10})
    page_model = PageModel(
        id=page_id,
        index=0,
        name=page_cfg.get("name", "Page 1"),
        preset="Custom",
        width=w_mm,
        height=h_mm,
        orientation="landscape" if w_mm > h_mm else "portrait",
        backgroundColor=page_cfg.get("backgroundColor", "#ffffff"),
        margins=PageMargins(**margins_cfg),
        sourcePreviewAssetId=preview_asset_id,
        elements=elements,
    )

    project = ProjectDocument(
        id=project_id,
        name=project_name,
        description=spec.get("description", "Reconstructed via PageStudio AI Kit"),
        createdAt=now,
        updatedAt=now,
        defaultLanguage=spec.get("defaultLanguage", "en"),
        sourceFile=source_info,
        importReport=ImportReport(
            sourceFilename=spec.get("sourceFilename", spec_path.name),
            sourceFormat="pdf",
            engineUsed="PageStudio AI Reconstructor Kit (Spec JSON -> Vector PDF)",
            pageCount=1,
            textBlockCount=sum(1 for e in elements if isinstance(e, TextElement)),
            imageCount=sum(1 for e in elements if isinstance(e, ImageElement)),
            shapeCount=sum(1 for e in elements if isinstance(e, (ShapeElement, LineElement))),
            qualityScore=98,
            qualityLabel="excellent",
        ),
        pages=[page_model],
        assets=assets,
        fonts=get_bundled_fonts(),
        thumbnailAssetId=preview_asset_id,
    )

    # Zero-token deterministic auto-fit pass!
    fit_adjustments: list[dict[str, Any]] = []
    if auto_fit:
        fit_adjustments = auto_fit_overflowing_text(project)
    remaining_overflows = _measure_dom_overflows(project)

    save_project_document(project)

    # Export HD vector PDF & .pagesstudio archive
    out_dir.mkdir(parents=True, exist_ok=True)
    safe_base = "".join(c if c.isalnum() or c in "-_" else "_" for c in project_id)
    pdf_bytes, validation = export_project_to_pdf(
        project,
        ExportPdfOptions(quality="print", embedFonts=True),
    )
    out_pdf = out_dir / f"{safe_base}_HD.pdf"
    out_pdf.write_bytes(pdf_bytes)

    archive_bytes = export_pagesstudio_archive(project_id, inline_project=project)
    out_archive = out_dir / f"{safe_base}_HD.pagesstudio"
    out_archive.write_bytes(archive_bytes)

    # Also export Adobe Illustrator-ready layered .svg file(s) + used editorial TTF fonts (0 extra LLM tokens!)
    svgs = export_project_to_illustrator_svgs(project)
    out_svgs: list[str] = []
    for idx_s, (_, svg_bytes) in enumerate(svgs, start=1):
        svg_name = f"{safe_base}_Illustrator.svg" if len(svgs) == 1 else f"{safe_base}_Page_{idx_s:02d}_Illustrator.svg"
        svg_path = out_dir / svg_name
        svg_path.write_bytes(svg_bytes)
        out_svgs.append(str(svg_path))

    used_fonts = collect_used_editorial_font_files(project)
    if used_fonts:
        fonts_out = out_dir / "fonts"
        fonts_out.mkdir(parents=True, exist_ok=True)
        for fp in used_fonts:
            shutil.copy2(fp, fonts_out / fp.name)

    visual_cmp = None
    if src_pdf_path.exists():
        visual_cmp = compare_pdfs_visually(
            src_pdf_path.read_bytes(),
            pdf_bytes,
            save_dir=work_dir / "compare",
            dpi=160,
        )

    report = {
        "projectId": project_id,
        "outputPdf": str(out_pdf),
        "outputArchive": str(out_archive),
        "outputIllustratorSvgs": out_svgs,
        "autoFitAdjustments": fit_adjustments,
        "remainingOverflows": remaining_overflows,
        "validation": validation,
        "visualCompare": visual_cmp,
    }
    (work_dir / "render_report.json").write_text(
        json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description="Render page_spec.json to HD Vector PDF + PageStudio Project.")
    parser.add_argument("--spec", required=True, help="Path to page_spec.json")
    parser.add_argument("--work", required=True, help="Working directory from analyze_page.py")
    parser.add_argument("--out", default=str(ROOT / "outputs"), help="Final outputs directory")
    parser.add_argument("--auto-fit", action="store_true", help="Deterministically auto-shrink overflowing text boxes (0 AI tokens)")
    args = parser.parse_args()

    rep = render_from_spec(Path(args.spec), Path(args.work), Path(args.out), auto_fit=args.auto_fit)
    print(json.dumps({
        "outputPdf": rep["outputPdf"],
        "outputArchive": rep["outputArchive"],
        "outputIllustratorSvgs": rep["outputIllustratorSvgs"],
        "autoFitAdjustmentsCount": len(rep["autoFitAdjustments"]),
        "remainingOverflows": rep["remainingOverflows"],
        "valid": rep["validation"]["valid"],
        "totalTextChars": rep["validation"]["totalTextChars"],
        "compareImage": (rep["visualCompare"]["pages"][0]["comparisonImagePath"] if rep["visualCompare"] else None),
    }, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
