from __future__ import annotations

import base64
import html
import io
import mimetypes
import re
import subprocess
import tempfile
from pathlib import Path
from typing import Any

import pymupdf as fitz  # PyMuPDF
from pypdf import PdfReader, PdfWriter

from .capabilities import find_chromium_executable
from .config import BUNDLED_FONTS_DIR, PT_TO_MM
from .fonts_service import build_bundled_font_css, build_editorial_font_css
from .models import (
    BackgroundElement,
    ExportPdfOptions,
    ImageElement,
    LineElement,
    PageModel,
    ProjectDocument,
    ShapeElement,
    TextElement,
)
from .storage import resolve_asset_path

PERSIAN_DIGITS = str.maketrans("0123456789", "۰۱۲۳۴۵۶۷۸۹")


def parse_page_range(range_str: str, total_pages: int) -> list[int]:
    """Parse 1-based page range like '1-3, 5' into sorted 0-based page indices."""
    if not range_str.strip():
        return list(range(total_pages))
    indices: set[int] = set()
    for part in range_str.split(","):
        token = part.strip()
        if not token:
            continue
        if "-" in token:
            bounds = token.split("-", 1)
            try:
                start = max(1, int(bounds[0].strip()))
                end = min(total_pages, int(bounds[1].strip()))
                for p in range(start, end + 1):
                    indices.add(p - 1)
            except ValueError:
                continue
        else:
            try:
                p = int(token)
                if 1 <= p <= total_pages:
                    indices.add(p - 1)
            except ValueError:
                continue
    return sorted(indices) if indices else list(range(total_pages))


def _resolve_asset_data_uri(
    project: ProjectDocument,
    asset_id: str,
    inline_assets: dict[str, str],
) -> str:
    if asset_id in inline_assets:
        return inline_assets[asset_id]
    fp = resolve_asset_path(project.id, asset_id)
    if fp and fp.exists():
        asset = project.assets.get(asset_id)
        mime = (asset.mimeType if asset else None) or mimetypes.guess_type(fp.name)[0] or "application/octet-stream"
        b64 = base64.b64encode(fp.read_bytes()).decode("ascii")
        return f"data:{mime};base64,{b64}"
    return ""


def _build_custom_fonts_css(
    project: ProjectDocument,
    inline_assets: dict[str, str],
    embed_fonts: bool,
) -> tuple[str, list[str]]:
    if not embed_fonts:
        return "", []
    css_blocks: list[str] = []
    skipped_restricted: list[str] = []

    # Bundled local fonts via data URI for 100% deterministic offline Chromium rendering
    for fname_glob in ("vazirmatn-*.woff2", "inter-*.woff2"):
        for fpath in sorted(BUNDLED_FONTS_DIR.glob(fname_glob)):
            name = fpath.name
            parts = name.replace(".woff2", "").split("-")
            if len(parts) >= 4:
                fam = "Vazirmatn" if parts[0] == "vazirmatn" else "Inter"
                subset = parts[1]
                weight = parts[2]
                b64 = base64.b64encode(fpath.read_bytes()).decode("ascii")
                urange = ""
                if fam == "Vazirmatn":
                    urange = (
                        "unicode-range: U+0600-06FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FEFF;"
                        if subset == "arabic"
                        else "unicode-range: U+0000-00FF, U+0131, U+2000-206F, U+20AC, U+2122, U+FEFF;"
                    )
                css_blocks.append(
                    f"""@font-face {{
  font-family: '{fam}';
  font-style: normal;
  font-weight: {weight};
  src: url('data:font/woff2;base64,{b64}') format('woff2');
  {urange}
}}"""
                )

    # Bundled editorial print TTF fonts (Source Sans 3, Jost, Source Serif 4)
    ed_css = build_editorial_font_css(embed_data_uri=True)
    if ed_css:
        css_blocks.append(ed_css)

    # Fallback file URLs if bundled dir uses build_bundled_font_css
    if not css_blocks:
        css_blocks.append(build_bundled_font_css(""))

    # Project uploaded custom fonts (respecting OS/2 embedding license!)
    format_map = {
        "ttf": "truetype",
        "otf": "opentype",
        "woff": "woff",
        "woff2": "woff2",
    }
    for fnt in project.fonts:
        if fnt.isBundled or fnt.isSystem or not fnt.assetId:
            continue
        if fnt.embeddingPermission == "restricted":
            skipped_restricted.append(fnt.family)
            continue
        uri = _resolve_asset_data_uri(project, fnt.assetId, inline_assets)
        if not uri:
            continue
        fmt = format_map.get(fnt.format.lower(), "truetype")
        css_blocks.append(
            f"""@font-face {{
  font-family: '{fnt.family}';
  font-style: {fnt.style};
  font-weight: {fnt.weight};
  src: url('{uri}') format('{fmt}');
}}"""
        )

    return "\n".join(css_blocks), skipped_restricted


def _format_page_number(page: PageModel, page_idx: int, total_pages: int) -> str:
    num = page.pageNumber.startAt + page_idx
    if page.pageNumber.format == "persian":
        return str(num).translate(PERSIAN_DIGITS)
    if page.pageNumber.format == "page-of-total":
        return f"صفحه {str(num).translate(PERSIAN_DIGITS)} از {str(total_pages).translate(PERSIAN_DIGITS)}"
    return str(num)


def _render_element_html(
    el: Any,
    project: ProjectDocument,
    inline_assets: dict[str, str],
) -> str:
    if not el.visible:
        return ""
    transform = f"rotate({el.rotation}deg)" if el.rotation else "none"
    common = (
        f"position:absolute;left:{el.x}mm;top:{el.y}mm;"
        f"width:{el.width}mm;height:{el.height}mm;"
        f"z-index:{el.zIndex};opacity:{el.opacity};"
        f"transform:{transform};transform-origin:center center;box-sizing:border-box;"
    )

    if isinstance(el, BackgroundElement):
        src = _resolve_asset_data_uri(project, el.assetId, inline_assets)
        if not src:
            return ""
        return (
            f'<div style="{common}overflow:hidden;pointer-events:none;">'
            f'<img src="{src}" style="width:100%;height:100%;object-fit:fill;display:block;" />'
            f"</div>"
        )

    if isinstance(el, ShapeElement):
        radius = "50%" if el.shapeKind == "ellipse" else f"{el.borderRadius}mm"
        border = f"{el.strokeWidth}pt solid {el.strokeColor}" if el.strokeWidth > 0 and el.strokeColor != "transparent" else "none"
        return (
            f'<div style="{common}background:{el.fillColor};border:{border};border-radius:{radius};"></div>'
        )

    if isinstance(el, LineElement):
        is_vertical = el.height > el.width * 2
        if is_vertical:
            return (
                f'<div style="{common}border-left:{el.strokeWidth}pt {el.strokeStyle} {el.strokeColor};"></div>'
            )
        return (
            f'<div style="{common}border-top:{el.strokeWidth}pt {el.strokeStyle} {el.strokeColor};"></div>'
        )

    if isinstance(el, ImageElement):
        asset_rec = project.assets.get(el.assetId)
        # Inline pure vector SVG markup directly when asset is SVG (no crop) so Chromium outputs razor-sharp vector PDF paths!
        ct, cr, cb, cl = el.crop.top, el.crop.right, el.crop.bottom, el.crop.left
        has_crop = any(v > 0.001 for v in (ct, cr, cb, cl))
        if (
            not has_crop
            and not el.flipX
            and not el.flipY
            and asset_rec is not None
            and asset_rec.mimeType == "image/svg+xml"
        ):
            fp = resolve_asset_path(project.id, el.assetId)
            if fp and fp.exists():
                svg_raw = fp.read_text(encoding="utf-8", errors="ignore").strip()
                # Strip XML prolog and namespace internal SVG IDs (clipPath/gradient/filter) per element so multiple SVGs never collide!
                svg_raw = re.sub(r"<\?xml[^>]*\?>", "", svg_raw).strip()
                prefix = re.sub(r"[^A-Za-z0-9_]", "_", el.id) + "_"
                found_ids = set(re.findall(r'\bid="([^"]+)"', svg_raw))
                for fid in sorted(found_ids, key=len, reverse=True):
                    svg_raw = svg_raw.replace(f'id="{fid}"', f'id="{prefix}{fid}"')
                    svg_raw = svg_raw.replace(f"url(#{fid})", f"url(#{prefix}{fid})")
                    svg_raw = svg_raw.replace(f'href="#{fid}"', f'href="#{prefix}{fid}"')
                svg_raw = re.sub(
                    r"<svg\b",
                    '<svg style="width:100%;height:100%;display:block;"',
                    svg_raw,
                    count=1,
                )
                return f'<div style="{common}overflow:visible;">{svg_raw}</div>'

        src = _resolve_asset_data_uri(project, el.assetId, inline_assets)
        if not src:
            return ""
        flip_parts: list[str] = []
        if el.flipX:
            flip_parts.append("scaleX(-1)")
        if el.flipY:
            flip_parts.append("scaleY(-1)")
        img_transform = " ".join(flip_parts) if flip_parts else "none"
        border = (
            f"{el.strokeWidth}pt solid {el.strokeColor}"
            if el.strokeWidth > 0 and el.strokeColor
            else "none"
        )
        # Apply non-destructive crop percentages via clip-path or scaled positioning
        if has_crop:
            vis_w = max(0.05, 1.0 - cl - cr)
            vis_h = max(0.05, 1.0 - ct - cb)
            inner_w = (1.0 / vis_w) * 100.0
            inner_h = (1.0 / vis_h) * 100.0
            inner_l = -(cl / vis_w) * 100.0
            inner_t = -(ct / vis_h) * 100.0
            img_style = (
                f"position:absolute;left:{inner_l:.3f}%;top:{inner_t:.3f}%;"
                f"width:{inner_w:.3f}%;height:{inner_h:.3f}%;"
                f"object-fit:{el.fit};transform:{img_transform};display:block;"
            )
        else:
            img_style = (
                f"width:100%;height:100%;object-fit:{el.fit};transform:{img_transform};display:block;"
            )
        return (
            f'<div style="{common}overflow:hidden;border-radius:{el.borderRadius}mm;border:{border};">'
            f'<img src="{src}" style="{img_style}" />'
            f"</div>"
        )

    if isinstance(el, TextElement):
        st = el.style
        justify_map = {"top": "flex-start", "middle": "center", "bottom": "flex-end"}
        jc = justify_map.get(st.verticalAlign, "flex-start")
        text_style = (
            f"{common}display:flex;flex-direction:column;justify-content:{jc};"
            f"font-family:'{st.fontFamily}','Source Sans 3','Vazirmatn','Inter','Tahoma',sans-serif;"
            f"font-size:{st.fontSize}pt;font-weight:{st.fontWeight};font-style:{st.fontStyle};"
            f"text-decoration:{st.textDecoration};color:{st.color};background:{st.backgroundColor};"
            f"line-height:{st.lineHeight};letter-spacing:{st.letterSpacing}pt;"
            f"word-spacing:{st.wordSpacing}pt;text-align:{st.textAlign};"
            f"padding:{st.paddingTop}mm {st.paddingRight}mm {st.paddingBottom}mm {st.paddingLeft}mm;"
            f"font-kerning:normal;font-feature-settings:'kern' 1,'liga' 1;text-rendering:geometricPrecision;"
            f"overflow:visible;word-break:break-word;overflow-wrap:break-word;"
        )
        dir_attr = st.direction if st.direction in ("rtl", "ltr") else "auto"
        lang_attr = ' lang="en"' if st.direction == "ltr" else (' lang="fa"' if st.direction == "rtl" else "")
        if el.richHtml:
            indent = f"{st.textIndent}mm" if st.textIndent else "0"
            return (
                f'<div dir="{dir_attr}"{lang_attr} style="{text_style}">'
                f'<div style="margin:0;text-indent:{indent};white-space:pre-wrap;">{el.richHtml}</div>'
                f"</div>"
            )
        paragraphs = el.content.split("\n")
        para_html_parts: list[str] = []
        for idx, ptxt in enumerate(paragraphs):
            mb = f"{st.paragraphSpacing}pt" if idx < len(paragraphs) - 1 else "0"
            indent = f"{st.textIndent}mm" if st.textIndent else "0"
            escaped = html.escape(ptxt) if ptxt else "&nbsp;"
            if el.hyperlink and idx == 0:
                href = html.escape(el.hyperlink, quote=True)
                escaped = f'<a href="{href}" style="color:inherit;text-decoration:inherit;">{escaped}</a>'
            para_html_parts.append(
                f'<p style="margin:0 0 {mb} 0;text-indent:{indent};white-space:pre-wrap;">{escaped}</p>'
            )
        return f'<div dir="{dir_attr}"{lang_attr} style="{text_style}">{"".join(para_html_parts)}</div>'

    return ""


def _render_crop_marks_svg(page_w: float, page_h: float, bleed: float) -> str:
    tw = page_w + bleed * 2
    th = page_h + bleed * 2
    mark = 4.0
    lines = [
        # Top-left
        (bleed, 0, bleed, mark),
        (0, bleed, mark, bleed),
        # Top-right
        (tw - bleed, 0, tw - bleed, mark),
        (tw - mark, bleed, tw, bleed),
        # Bottom-left
        (bleed, th - mark, bleed, th),
        (0, th - bleed, mark, th - bleed),
        # Bottom-right
        (tw - bleed, th - mark, tw - bleed, th),
        (tw - mark, th - bleed, tw, th - bleed),
    ]
    svg_lines = "".join(
        f'<line x1="{x1}mm" y1="{y1}mm" x2="{x2}mm" y2="{y2}mm" stroke="#111111" stroke-width="0.25pt" />'
        for x1, y1, x2, y2 in lines
    )
    return (
        f'<svg style="position:absolute;inset:0;width:{tw}mm;height:{th}mm;z-index:9999;pointer-events:none;" '
        f'xmlns="http://www.w3.org/2000/svg">{svg_lines}</svg>'
    )


def build_export_html(
    project: ProjectDocument,
    selected_pages: list[tuple[int, PageModel]],
    options: ExportPdfOptions,
    inline_assets: dict[str, str],
) -> tuple[str, list[str]]:
    fonts_css, skipped_fonts = _build_custom_fonts_css(project, inline_assets, options.embedFonts)
    page_css_rules: list[str] = []
    pages_html: list[str] = []
    total_pages = len(project.pages)

    for order_idx, (orig_idx, pg) in enumerate(selected_pages):
        bleed = pg.bleed if options.includeBleed and pg.bleed > 0 else (3.0 if options.includeCropMarks else 0.0)
        sheet_w = round(pg.width + bleed * 2, 2)
        sheet_h = round(pg.height + bleed * 2, 2)
        page_rule_name = f"ps_page_{order_idx}"

        page_css_rules.append(
            f"@page {page_rule_name} {{ size: {sheet_w}mm {sheet_h}mm; margin: 0; }}"
        )

        # Render elements sorted by zIndex
        sorted_els = sorted(pg.elements, key=lambda e: e.zIndex)
        els_html = "".join(_render_element_html(e, project, inline_assets) for e in sorted_els)

        # Header / Footer / Page Number
        chrome_html: list[str] = []
        if pg.header.enabled and pg.header.text:
            chrome_html.append(
                f'<div dir="auto" style="position:absolute;top:5mm;left:{pg.margins.left}mm;right:{pg.margins.right}mm;'
                f"text-align:{pg.header.align};font-size:{pg.header.fontSize}pt;color:{pg.header.color};"
                f"font-family:'Vazirmatn','Inter',sans-serif;z-index:900;\">{html.escape(pg.header.text)}</div>"
            )
        if pg.footer.enabled and pg.footer.text:
            chrome_html.append(
                f'<div dir="auto" style="position:absolute;bottom:5mm;left:{pg.margins.left}mm;right:{pg.margins.right}mm;'
                f"text-align:{pg.footer.align};font-size:{pg.footer.fontSize}pt;color:{pg.footer.color};"
                f"font-family:'Vazirmatn','Inter',sans-serif;z-index:900;\">{html.escape(pg.footer.text)}</div>"
            )
        if pg.pageNumber.enabled:
            num_str = _format_page_number(pg, orig_idx, total_pages)
            pos = pg.pageNumber.position
            v_css = "top:5mm;" if pos.startswith("top") else "bottom:5mm;"
            h_align = "center" if pos.endswith("center") else ("right" if pos.endswith("right") else "left")
            chrome_html.append(
                f'<div dir="auto" style="position:absolute;{v_css}left:{pg.margins.left}mm;right:{pg.margins.right}mm;'
                f"text-align:{h_align};font-size:{pg.pageNumber.fontSize}pt;color:{pg.pageNumber.color};"
                f"font-family:'Vazirmatn','Inter',sans-serif;z-index:910;\">{html.escape(num_str)}</div>"
            )

        crop_svg = _render_crop_marks_svg(pg.width, pg.height, bleed) if options.includeCropMarks else ""

        pages_html.append(
            f'<section class="ps-sheet" style="page:{page_rule_name};width:{sheet_w}mm;height:{sheet_h}mm;'
            f'background:{pg.backgroundColor};position:relative;overflow:hidden;page-break-after:always;break-after:page;">'
            f'<div class="ps-page-inner" style="position:absolute;left:{bleed}mm;top:{bleed}mm;'
            f'width:{pg.width}mm;height:{pg.height}mm;background:{pg.backgroundColor};overflow:hidden;">'
            f'{els_html}{"".join(chrome_html)}'
            f"</div>{crop_svg}</section>"
        )

    doc_html = f"""<!doctype html>
<html lang="{project.defaultLanguage}">
<head>
<meta charset="UTF-8" />
<title>{html.escape(project.name)}</title>
<style>
{fonts_css}
* {{ box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }}
html, body {{ margin: 0; padding: 0; background: #ffffff; }}
{chr(10).join(page_css_rules)}
.ps-sheet:last-child {{ page-break-after: auto !important; break-after: auto !important; }}
</style>
</head>
<body>
{"".join(pages_html)}
</body>
</html>"""
    return doc_html, skipped_fonts


def _render_html_to_pdf_chromium(doc_html: str) -> bytes:
    """Render standalone HTML to deterministic high-fidelity PDF via local Chromium / Playwright."""
    chrome_path = find_chromium_executable()
    with tempfile.TemporaryDirectory() as tmpdir:
        html_path = Path(tmpdir) / "export.html"
        pdf_path = Path(tmpdir) / "output.pdf"
        html_path.write_text(doc_html, encoding="utf-8")
        file_url = html_path.as_uri()

        # Primary engine: Playwright with locally installed Chrome/Edge (zero browser downloads!)
        try:
            from playwright.sync_api import sync_playwright

            with sync_playwright() as p:
                launch_kwargs: dict[str, Any] = {
                    "headless": True,
                    "args": [
                        "--disable-gpu",
                        "--no-sandbox",
                        "--font-render-hinting=none",
                        "--allow-file-access-from-files",
                    ],
                }
                if chrome_path:
                    launch_kwargs["executable_path"] = chrome_path
                browser = p.chromium.launch(**launch_kwargs)
                try:
                    page = browser.new_page()
                    page.goto(file_url, wait_until="networkidle")
                    page.evaluate("() => document.fonts.ready")
                    pdf_bytes = page.pdf(
                        print_background=True,
                        prefer_css_page_size=True,
                        margin={"top": "0mm", "right": "0mm", "bottom": "0mm", "left": "0mm"},
                        scale=1.0,
                    )
                    return pdf_bytes
                finally:
                    browser.close()
        except Exception as pw_err:
            # Secondary fallback: direct Chrome headless CLI
            if chrome_path:
                res = subprocess.run(
                    [
                        chrome_path,
                        "--headless=new",
                        "--disable-gpu",
                        "--no-pdf-header-footer",
                        f"--print-to-pdf={pdf_path}",
                        file_url,
                    ],
                    capture_output=True,
                    text=True,
                    timeout=90,
                    check=False,
                )
                if res.returncode == 0 and pdf_path.exists() and pdf_path.stat().st_size > 0:
                    return pdf_path.read_bytes()
            raise RuntimeError(f"Chromium PDF export failed: {pw_err}") from pw_err


def _apply_pdf_metadata(pdf_bytes: bytes, project: ProjectDocument, pdf_a: bool) -> bytes:
    """Attach clean PDF Info metadata and optional PDF/A-2b XMP identification packet."""
    reader = PdfReader(io.BytesIO(pdf_bytes))
    writer = PdfWriter()
    for p in reader.pages:
        writer.add_page(p)
    writer.add_metadata(
        {
            "/Title": project.name,
            "/Creator": "PageStudio Local Document Studio",
            "/Producer": "PageStudio Chromium Print Engine",
            "/Subject": project.description or "Editable Multi-Page Document",
        }
    )
    out = io.BytesIO()
    writer.write(out)
    result = out.getvalue()

    if pdf_a:
        # Add XMP PDF/A-2b identification metadata via PyMuPDF
        doc = fitz.open(stream=result, filetype="pdf")
        try:
            safe_title = html.escape(project.name)
            xmp = f"""<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">
      <pdfaid:part>2</pdfaid:part>
      <pdfaid:conformance>B</pdfaid:conformance>
    </rdf:Description>
    <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">
      <dc:title><rdf:Alt><rdf:li xml:lang="x-default">{safe_title}</rdf:li></rdf:Alt></dc:title>
    </rdf:Description>
  </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>"""
            doc.set_xml_metadata(xmp)
            result = doc.tobytes(garbage=3, deflate=True)
        finally:
            doc.close()
    return result


def validate_exported_pdf(
    pdf_bytes: bytes,
    expected_pages: list[PageModel],
    include_bleed: bool = False,
    include_crop_marks: bool = False,
) -> dict[str, Any]:
    """Deterministically inspect exported PDF geometry, selectable text, fonts, images, and links."""
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    try:
        pages_report: list[dict[str, Any]] = []
        total_chars = 0
        all_fonts: set[str] = set()
        total_images = 0
        total_links = 0
        dimension_ok = True

        for i in range(len(doc)):
            pg = doc[i]
            w_mm = round(float(pg.rect.width) * PT_TO_MM, 2)
            h_mm = round(float(pg.rect.height) * PT_TO_MM, 2)
            txt = pg.get_text("text").strip()
            total_chars += len(txt)
            pg_fonts = [f[3] for f in (pg.get_fonts() or []) if len(f) > 3]
            all_fonts.update(pg_fonts)
            pg_imgs = len(pg.get_images() or [])
            total_images += pg_imgs
            pg_links = len([l for l in (pg.get_links() or []) if l.get("uri")])
            total_links += pg_links

            exp_w = None
            exp_h = None
            matches = True
            if i < len(expected_pages):
                ep = expected_pages[i]
                bleed = ep.bleed if include_bleed and ep.bleed > 0 else (3.0 if include_crop_marks else 0.0)
                exp_w = round(ep.width + bleed * 2, 2)
                exp_h = round(ep.height + bleed * 2, 2)
                if abs(w_mm - exp_w) > 1.5 or abs(h_mm - exp_h) > 1.5:
                    matches = False
                    dimension_ok = False

            pages_report.append(
                {
                    "pageIndex": i,
                    "widthMm": w_mm,
                    "heightMm": h_mm,
                    "expectedWidthMm": exp_w,
                    "expectedHeightMm": exp_h,
                    "dimensionsMatch": matches,
                    "textLength": len(txt),
                    "imageCount": pg_imgs,
                    "linkCount": pg_links,
                }
            )

        return {
            "valid": len(doc) == len(expected_pages) and dimension_ok,
            "pageCount": len(doc),
            "expectedPageCount": len(expected_pages),
            "dimensionsValid": dimension_ok,
            "totalTextChars": total_chars,
            "hasSelectableText": total_chars > 0,
            "embeddedFonts": sorted(all_fonts),
            "totalImages": total_images,
            "totalLinks": total_links,
            "sizeBytes": len(pdf_bytes),
            "pages": pages_report,
        }
    finally:
        doc.close()


def export_project_to_pdf(
    project: ProjectDocument,
    options: ExportPdfOptions,
    inline_assets: dict[str, str] | None = None,
) -> tuple[bytes, dict[str, Any]]:
    inline = inline_assets or {}
    total = len(project.pages)
    if total == 0:
        raise ValueError("Project has no pages to export.")

    if options.pageSelection == "current":
        idx = max(0, min(total - 1, options.currentPageIndex))
        indices = [idx]
    elif options.pageSelection == "custom":
        indices = parse_page_range(options.customRange, total)
    else:
        indices = list(range(total))

    selected_pages = [(i, project.pages[i]) for i in indices]
    doc_html, skipped_restricted = build_export_html(project, selected_pages, options, inline)
    raw_pdf = _render_html_to_pdf_chromium(doc_html)
    final_pdf = _apply_pdf_metadata(raw_pdf, project, options.pdfA)
    validation = validate_exported_pdf(
        final_pdf,
        [pg for _, pg in selected_pages],
        include_bleed=options.includeBleed,
        include_crop_marks=options.includeCropMarks,
    )
    validation["skippedRestrictedFonts"] = skipped_restricted
    validation["pdfA"] = options.pdfA
    return final_pdf, validation
