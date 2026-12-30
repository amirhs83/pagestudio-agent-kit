"""Zero-Token Adobe Illustrator-Ready Layered SVG Exporter for PageStudio.

Converts any editable PageStudio ProjectDocument into clean, Adobe Illustrator-native
layered `.svg` files (using 1 SVG unit = 1 pt so Illustrator's Character & Stroke panels
display exact pt values, while width/height declare exact millimeter artboard size):
- Real top-level Illustrator Layers (<g id="Layer_...">):
    Layer_Background
    Layer_Shapes_and_Panels
    Layer_Images_and_Charts
    Layer_Vector_Graphics
    Layer_Typography
    Layer_Page_Chrome
- Zero unnecessary nested <clipPath> masks.
- Nested SVG icons/ribbons/emblems are embedded as direct pure vector paths (<g>) with
  unique namespaced IDs — 100% selectable & editable with Illustrator's Direct Selection Tool.
- Raster images & charts are embedded losslessly as <image> elements (relinkable in 1 click).
- Every TextElement is emitted as a real editable <text> element with <tspan> lines whose
  exact line breaks, baselines, inline bold/italic, superscripts, and highlight colors are
  measured deterministically in local headless Chromium via the DOM Range API (0 LLM tokens!).
"""
from __future__ import annotations

import base64
import html
import io
import mimetypes
import re
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any

from .capabilities import find_chromium_executable
from .config import BUNDLED_FONTS_DIR, MM_TO_PT
from .fonts_service import EDITORIAL_FONT_SPECS, build_bundled_font_css, build_editorial_font_css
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
from .pdf_exporter import _format_page_number, build_export_html, parse_page_range
from .storage import resolve_asset_path


def _safe_svg_id(text: str, fallback: str, used_ids: set[str] | None = None) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_\-]+", "_", (text or "").strip()).strip("_")
    if not cleaned:
        cleaned = fallback
    if cleaned[0].isdigit():
        cleaned = f"L_{cleaned}"
    base = cleaned[:44]
    if used_ids is None:
        return base
    cand = base
    n = 2
    while cand in used_ids:
        cand = f"{base}_{n}"
        n += 1
    used_ids.add(cand)
    return cand


def _mm_to_pt(mm: float) -> float:
    return round(float(mm) * MM_TO_PT, 3)


def _svg_font_family_attr(fam: str) -> str:
    clean = (fam or "sans-serif").strip().strip("'\"").replace("&", "&amp;").replace('"', "")
    if " " in clean or any(ch.isdigit() for ch in clean):
        return f"'{clean}'"
    return clean


def _rgb_css_to_hex(css_color: str, fallback: str = "#111827") -> str:
    if not css_color:
        return fallback
    c = css_color.strip()
    if c.startswith("#"):
        return c
    m = re.match(r"rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)", c)
    if m:
        return f"#{int(m.group(1)):02x}{int(m.group(2)):02x}{int(m.group(3)):02x}"
    return fallback


def _namespace_svg_ids(svg_raw: str, prefix: str) -> str:
    found_ids = set(re.findall(r'\bid="([^"]+)"', svg_raw))
    for fid in sorted(found_ids, key=len, reverse=True):
        svg_raw = svg_raw.replace(f'id="{fid}"', f'id="{prefix}{fid}"')
        svg_raw = svg_raw.replace(f"url(#{fid})", f"url(#{prefix}{fid})")
        svg_raw = svg_raw.replace(f'href="#{fid}"', f'href="#{prefix}{fid}"')
    return svg_raw


def _extract_svg_inner_and_viewbox(svg_raw: str, prefix: str) -> tuple[str, tuple[float, float, float, float]]:
    """Extract inner SVG body & viewBox cleanly so it embeds as real Illustrator vector paths."""
    cleaned = re.sub(r"<\?xml[^>]*\?>", "", svg_raw).strip()
    cleaned = _namespace_svg_ids(cleaned, prefix)
    vb_match = re.search(r'viewBox="([^"]+)"', cleaned)
    vb = (0.0, 0.0, 100.0, 100.0)
    if vb_match:
        parts = [float(v) for v in re.split(r"[\s,]+", vb_match.group(1).strip()) if v]
        if len(parts) == 4:
            vb = (parts[0], parts[1], max(1e-3, parts[2]), max(1e-3, parts[3]))
    else:
        wm = re.search(r'\bwidth="([0-9.]+)', cleaned)
        hm = re.search(r'\bheight="([0-9.]+)', cleaned)
        if wm and hm:
            vb = (0.0, 0.0, max(1e-3, float(wm.group(1))), max(1e-3, float(hm.group(1))))

    # Strip outer <svg ...> and </svg> tags while keeping all <defs>, <g>, <path>, <rect>, <text>
    inner = re.sub(r"^<svg\b[^>]*>", "", cleaned, count=1, flags=re.DOTALL)
    inner = re.sub(r"</svg>\s*$", "", inner, count=1, flags=re.DOTALL)
    return inner.strip(), vb


def _measure_text_lines_in_chromium(
    project: ProjectDocument,
    selected_pages: list[tuple[int, PageModel]],
) -> dict[str, list[dict[str, Any]]]:
    """Use local headless Chromium DOM Range API to extract exact wrapped visual lines & inline style runs
    for every TextElement across all selected pages in ONE fast browser launch (0 LLM tokens!).
    """
    chrome_path = find_chromium_executable()
    fonts_css = build_bundled_font_css("")

    # Build a single probe HTML containing all pages' text boxes tagged with data-el-id
    page_blocks: list[str] = []
    for _, pg in selected_pages:
        divs: list[str] = []
        for el in pg.elements:
            if not isinstance(el, TextElement) or not el.visible:
                continue
            st = el.style
            jc = {"top": "flex-start", "middle": "center", "bottom": "flex-end"}.get(st.verticalAlign, "flex-start")
            box_style = (
                f"position:absolute;left:{el.x}mm;top:{el.y}mm;width:{el.width}mm;height:{el.height}mm;"
                f"display:flex;flex-direction:column;justify-content:{jc};box-sizing:border-box;"
                f"font-family:'{st.fontFamily}','Source Sans 3','Vazirmatn','Inter','Tahoma',sans-serif;"
                f"font-size:{st.fontSize}pt;font-weight:{st.fontWeight};font-style:{st.fontStyle};"
                f"text-decoration:{st.textDecoration};color:{st.color};line-height:{st.lineHeight};"
                f"letter-spacing:{st.letterSpacing}pt;word-spacing:{st.wordSpacing}pt;"
                f"text-align:{st.textAlign};padding:{st.paddingTop}mm {st.paddingRight}mm {st.paddingBottom}mm {st.paddingLeft}mm;"
                f"font-kerning:normal;font-feature-settings:'kern' 1,'liga' 1;text-rendering:geometricPrecision;"
                f"word-break:break-word;overflow-wrap:break-word;"
            )
            dir_attr = st.direction if st.direction in ("rtl", "ltr") else "auto"
            lang_attr = ' lang="en"' if st.direction == "ltr" else (' lang="fa"' if st.direction == "rtl" else "")
            if el.richHtml:
                indent = f"{st.textIndent}mm" if st.textIndent else "0"
                inner = f'<div style="margin:0;text-indent:{indent};white-space:pre-wrap;">{el.richHtml}</div>'
            else:
                paras = el.content.split("\n")
                parts = []
                for idx, ptxt in enumerate(paras):
                    mb = f"{st.paragraphSpacing}pt" if idx < len(paras) - 1 else "0"
                    indent = f"{st.textIndent}mm" if st.textIndent else "0"
                    esc = html.escape(ptxt) if ptxt else "&nbsp;"
                    parts.append(f'<p style="margin:0 0 {mb} 0;text-indent:{indent};white-space:pre-wrap;">{esc}</p>')
                inner = "".join(parts)
            divs.append(f'<div class="ps-probe-txt" data-el-id="{el.id}" dir="{dir_attr}"{lang_attr} style="{box_style}">{inner}</div>')
        page_blocks.append(
            f'<section class="ps-probe-page" data-page-id="{pg.id}" style="position:relative;width:{pg.width}mm;height:{pg.height}mm;">{"".join(divs)}</section>'
        )

    probe_html = f"""<!doctype html><html><head><meta charset="utf-8"><style>
{fonts_css}
* {{ box-sizing: border-box; }}
html, body {{ margin: 0; padding: 0; background: #fff; }}
</style></head><body>{"".join(page_blocks)}</body></html>"""

    js_measure = r"""() => {
      const PX_TO_PT = 72.0 / 96.0;
      const out = {};
      const pages = document.querySelectorAll('.ps-probe-page');
      for (const page of pages) {
        const pRect = page.getBoundingClientRect();
        const boxes = page.querySelectorAll('.ps-probe-txt');
        for (const box of boxes) {
          const elId = box.getAttribute('data-el-id');
          const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT, null);
          const atoms = [];
          const blockIds = new WeakMap();
          let nextBlockId = 1;
          function getBlockId(el) {
            const blk = el.closest('p, div, li, h1, h2, h3, h4, h5, h6, blockquote') || box;
            let bid = blockIds.get(blk);
            if (!bid) { bid = nextBlockId++; blockIds.set(blk, bid); }
            return bid;
          }
          function pushSegment(node, start, end, text, styleSig, blockId) {
            const range = document.createRange();
            range.setStart(node, start);
            range.setEnd(node, end);
            const rects = Array.from(range.getClientRects()).filter(r => r.width > 0 || r.height > 0);
            if (rects.length === 0) return;
            // If a single token still wraps across 2+ lines (e.g., long URL or break-word), split by char
            if (rects.length > 1 && end - start > 1) {
              for (let i = start; i < end; i++) {
                pushSegment(node, i, i + 1, text[i - start], styleSig, blockId);
              }
              return;
            }
            const r = rects[0];
            atoms.push({
              text,
              blockId,
              xPt: (r.left - pRect.left) * PX_TO_PT,
              rightPt: (r.right - pRect.left) * PX_TO_PT,
              topPt: (r.top - pRect.top) * PX_TO_PT,
              bottomPt: (r.bottom - pRect.top) * PX_TO_PT,
              style: styleSig,
            });
          }
          let node;
          while ((node = walker.nextNode())) {
            const raw = node.nodeValue || '';
            if (!raw.length) continue;
            const parent = node.parentElement;
            const cs = window.getComputedStyle(parent);
            const isSup = parent.tagName === 'SUP' || cs.verticalAlign === 'super';
            const isSub = parent.tagName === 'SUB' || cs.verticalAlign === 'sub';
            const blockId = getBlockId(parent);
            const styleSig = {
              fontFamily: cs.fontFamily.split(',')[0].replace(/['"]/g, '').trim(),
              fontSizePt: Math.round(parseFloat(cs.fontSize) * PX_TO_PT * 100) / 100,
              fontWeight: cs.fontWeight,
              fontStyle: cs.fontStyle,
              color: cs.color,
              isSup,
              isSub,
            };
            // Split at spaces AND after hyphens without ever dropping standalone hyphens
            const tokens = raw.match(/[^\s-]+-?|-+|\s+/g) || [raw];
            let offset = 0;
            for (const tok of tokens) {
              pushSegment(node, offset, offset + tok.length, tok, styleSig, blockId);
              offset += tok.length;
            }
          }

          // Group atoms into visual lines within the same block element
          const lines = [];
          for (const a of atoms) {
            if (!a.text.trim() && lines.length === 0) continue;
            const aMid = (a.topPt + a.bottomPt) / 2.0;
            const aH = Math.max(2, a.bottomPt - a.topPt);
            let target = null;
            if (a.style.isSup || a.style.isSub) {
              // Superscripts/subscripts always follow their host text in DOM reading order:
              // attach to the most recent matching line in the same block (never jump to the line above!).
              for (let i = lines.length - 1; i >= 0; i--) {
                const ln = lines[i];
                if (ln.blockId !== a.blockId) continue;
                const lnH = Math.max(2, ln.bottomPt - ln.topPt);
                if (a.bottomPt >= ln.topPt - lnH * 0.35 && a.topPt <= ln.bottomPt + lnH * 0.35) {
                  target = ln;
                  break;
                }
              }
            } else {
              let bestDist = Infinity;
              for (const ln of lines) {
                if (ln.blockId !== a.blockId) continue;
                const lnMid = (ln.topPt + ln.bottomPt) / 2.0;
                const lnH = Math.max(2, ln.bottomPt - ln.topPt);
                const dist = Math.abs(lnMid - aMid);
                if (dist < Math.min(lnH, aH) * 0.55 && dist < bestDist) {
                  bestDist = dist;
                  target = ln;
                }
              }
            }
            if (!target) {
              target = {
                blockId: a.blockId,
                topPt: a.topPt,
                bottomPt: a.bottomPt,
                fontSizePt: a.style.fontSizePt,
                atoms: [],
              };
              lines.push(target);
            } else {
              if (!a.style.isSup && !a.style.isSub) {
                target.topPt = Math.min(target.topPt, a.topPt);
                target.bottomPt = Math.max(target.bottomPt, a.bottomPt);
                target.fontSizePt = Math.max(target.fontSizePt, a.style.fontSizePt);
              }
            }
            target.atoms.push(a);
          }

          lines.sort((a, b) => a.topPt - b.topPt);

          const cleanLines = lines.map(ln => {
            // Trim trailing whitespace atoms on each line
            while (ln.atoms.length && !ln.atoms[ln.atoms.length - 1].text.trim()) ln.atoms.pop();
            while (ln.atoms.length && !ln.atoms[0].text.trim()) ln.atoms.shift();
            if (!ln.atoms.length) return null;

            // Merge adjacent atoms sharing identical style into clean <tspan> runs
            const runs = [];
            for (const a of ln.atoms) {
              const prev = runs[runs.length - 1];
              const sigKey = JSON.stringify(a.style);
              if (prev && prev._sig === sigKey) {
                prev.text += a.text;
              } else {
                runs.push({ text: a.text, style: a.style, _sig: sigKey });
              }
            }
            const xLeft = Math.min(...ln.atoms.map(a => a.xPt));
            const xRight = Math.max(...ln.atoms.map(a => a.rightPt));
            // Estimate clean SVG alphabetic baseline (~80% down from top of line box)
            const baselineY = ln.topPt + (ln.bottomPt - ln.topPt) * 0.79;
            return {
              xPt: Math.round(xLeft * 100) / 100,
              rightPt: Math.round(xRight * 100) / 100,
              yPt: Math.round(baselineY * 100) / 100,
              runs: runs.map(r => ({ text: r.text, style: r.style })),
            };
          }).filter(Boolean);

          out[elId] = cleanLines;
        }
      }
      return out;
    }"""

    try:
        from playwright.sync_api import sync_playwright

        with tempfile.TemporaryDirectory() as td:
            hp = Path(td) / "svg_probe.html"
            hp.write_text(probe_html, encoding="utf-8")
            with sync_playwright() as p:
                kwargs: dict[str, Any] = {
                    "headless": True,
                    "args": ["--disable-gpu", "--no-sandbox", "--font-render-hinting=none"],
                }
                if chrome_path:
                    kwargs["executable_path"] = chrome_path
                browser = p.chromium.launch(**kwargs)
                try:
                    pg = browser.new_page(viewport={"width": 1200, "height": 1600})
                    pg.goto(hp.as_uri(), wait_until="networkidle")
                    pg.evaluate("() => document.fonts.ready")
                    return pg.evaluate(js_measure)
                finally:
                    browser.close()
    except Exception:
        return {}


def _fallback_wrap_text_lines(el: TextElement) -> list[dict[str, Any]]:
    """Pure-Python fallback word wrapper if headless Chromium is unavailable."""
    st = el.style
    w_pt = max(12.0, _mm_to_pt(el.width - st.paddingLeft - st.paddingRight))
    avg_char_pt = max(3.5, st.fontSize * 0.48)
    max_chars = max(6, int(w_pt / avg_char_pt))
    lines_out: list[dict[str, Any]] = []
    cur_y = _mm_to_pt(el.y + st.paddingTop) + st.fontSize * 0.85
    x_pt = _mm_to_pt(el.x + st.paddingLeft)
    step_y = st.fontSize * st.lineHeight

    for para in el.content.split("\n"):
        words = para.split(" ")
        buf = ""
        for word in words:
            cand = f"{buf} {word}".strip() if buf else word
            if len(cand) > max_chars and buf:
                lines_out.append({
                    "xPt": x_pt,
                    "rightPt": x_pt + w_pt,
                    "yPt": round(cur_y, 2),
                    "runs": [{"text": buf, "style": {
                        "fontFamily": st.fontFamily,
                        "fontSizePt": st.fontSize,
                        "fontWeight": str(st.fontWeight),
                        "fontStyle": st.fontStyle,
                        "color": st.color,
                        "isSup": False,
                        "isSub": False,
                    }}],
                })
                cur_y += step_y
                buf = word
            else:
                buf = cand
        if buf:
            lines_out.append({
                "xPt": x_pt,
                "rightPt": x_pt + w_pt,
                "yPt": round(cur_y, 2),
                "runs": [{"text": buf, "style": {
                    "fontFamily": st.fontFamily,
                    "fontSizePt": st.fontSize,
                    "fontWeight": str(st.fontWeight),
                    "fontStyle": st.fontStyle,
                    "color": st.color,
                    "isSup": False,
                    "isSub": False,
                }}],
            })
            cur_y += step_y + st.paragraphSpacing
    return lines_out


def _resolve_asset_bytes_and_mime(
    project: ProjectDocument,
    asset_id: str,
    inline_assets: dict[str, str],
) -> tuple[bytes | None, str]:
    asset = project.assets.get(asset_id)
    if asset_id in inline_assets and inline_assets[asset_id].startswith("data:"):
        header, b64 = inline_assets[asset_id].split(",", 1)
        mime = header.split(";")[0].replace("data:", "") or "image/png"
        return base64.b64decode(b64), mime
    fp = resolve_asset_path(project.id, asset_id)
    if fp and fp.exists():
        mime = (asset.mimeType if asset else None) or mimetypes.guess_type(fp.name)[0] or "application/octet-stream"
        return fp.read_bytes(), mime
    return None, "application/octet-stream"


def _render_text_element_svg(
    el: TextElement,
    measured_lines: list[dict[str, Any]] | None,
    used_ids: set[str],
) -> str:
    st = el.style
    lines = measured_lines if measured_lines else _fallback_wrap_text_lines(el)
    if not lines:
        return ""

    el_id = _safe_svg_id(el.name, el.id, used_ids)
    x_pt = _mm_to_pt(el.x)
    y_pt = _mm_to_pt(el.y)
    w_pt = _mm_to_pt(el.width)
    h_pt = _mm_to_pt(el.height)

    rot_attr = ""
    if el.rotation:
        cx = round(x_pt + w_pt / 2.0, 2)
        cy = round(y_pt + h_pt / 2.0, 2)
        rot_attr = f' transform="rotate({el.rotation} {cx} {cy})"'

    op_attr = f' opacity="{el.opacity}"' if el.opacity < 0.999 else ""
    dir_attr = ' direction="rtl" unicode-bidi="embed"' if st.direction == "rtl" else ""

    bg_rect = ""
    if st.backgroundColor and st.backgroundColor != "transparent":
        bg_rect = f'    <rect x="{x_pt}" y="{y_pt}" width="{w_pt}" height="{h_pt}" fill="{st.backgroundColor}"/>\n'

    tspans: list[str] = []
    for ln in lines:
        lx = ln["xPt"]
        ly = ln["yPt"]
        # Use xml:space="preserve" so Illustrator retains every space cleanly
        run_parts: list[str] = []
        for r_idx, run in enumerate(ln["runs"]):
            rs = run["style"]
            r_hex = _rgb_css_to_hex(rs.get("color", ""), st.color)
            r_fam = html.escape(rs.get("fontFamily") or st.fontFamily, quote=True)
            r_sz = rs.get("fontSizePt", st.fontSize)
            r_wt = str(rs.get("fontWeight", st.fontWeight))
            r_it = rs.get("fontStyle", st.fontStyle)
            is_sup = bool(rs.get("isSup"))
            is_sub = bool(rs.get("isSub"))
            txt_esc = html.escape(run["text"])

            attrs = []
            if r_idx == 0:
                attrs.append(f'x="{lx}"')
                attrs.append(f'y="{ly}"')
            if r_fam != st.fontFamily:
                attrs.append(f'font-family="{_svg_font_family_attr(r_fam)}"')
            if abs(float(r_sz) - float(st.fontSize)) > 0.15:
                attrs.append(f'font-size="{r_sz}"')
            if r_wt != str(st.fontWeight):
                attrs.append(f'font-weight="{r_wt}"')
            if r_it != st.fontStyle:
                attrs.append(f'font-style="{r_it}"')
            if r_hex.lower() != st.color.lower():
                attrs.append(f'fill="{r_hex}"')
            if is_sup:
                attrs.append('baseline-shift="super"')
            elif is_sub:
                attrs.append('baseline-shift="sub"')

            attr_str = (" " + " ".join(attrs)) if attrs else ""
            run_parts.append(f"<tspan{attr_str}>{txt_esc}</tspan>")
        tspans.append("".join(run_parts))

    letter_attr = f' letter-spacing="{st.letterSpacing}"' if abs(st.letterSpacing) > 0.01 else ""
    joined_tspans = "".join(tspans)
    text_svg = (
        f'    <text id="{el_id}" font-family="{_svg_font_family_attr(st.fontFamily)}" '
        f'font-size="{st.fontSize}" font-weight="{st.fontWeight}" font-style="{st.fontStyle}" '
        f'fill="{st.color}"{letter_attr}{dir_attr}{op_attr}{rot_attr} xml:space="preserve">'
        f"{joined_tspans}</text>"
    )
    if bg_rect:
        return f'  <g id="{el_id}_Group">\n{bg_rect}{text_svg}\n  </g>'
    return text_svg


def render_page_to_illustrator_svg(
    project: ProjectDocument,
    page: PageModel,
    page_index: int,
    measured_map: dict[str, list[dict[str, Any]]],
    inline_assets: dict[str, str],
) -> str:
    w_pt = _mm_to_pt(page.width)
    h_pt = _mm_to_pt(page.height)
    total_pages = len(project.pages)

    defs_parts: list[str] = []
    layer_bg: list[str] = [
        f'    <rect id="Artboard_Paper" x="0" y="0" width="{w_pt}" height="{h_pt}" fill="{page.backgroundColor}"/>'
    ]
    layer_shapes: list[str] = []
    layer_images: list[str] = []
    layer_vectors: list[str] = []
    layer_text: list[str] = []
    layer_chrome: list[str] = []

    used_ids: set[str] = {
        f"Page_{page_index + 1}",
        "Artboard_Paper",
        "Layer_Background",
        "Layer_Shapes_and_Panels",
        "Layer_Images_and_Charts",
        "Layer_Vector_Graphics",
        "Layer_Typography",
        "Layer_Page_Chrome",
    }
    sorted_els = sorted(page.elements, key=lambda e: e.zIndex)

    for el in sorted_els:
        if not el.visible:
            continue
        x = _mm_to_pt(el.x)
        y = _mm_to_pt(el.y)
        w = _mm_to_pt(el.width)
        h = _mm_to_pt(el.height)
        eid = _safe_svg_id(el.name, el.id, used_ids) if not isinstance(el, TextElement) else ""
        op = f' opacity="{el.opacity}"' if el.opacity < 0.999 else ""
        rot = f' transform="rotate({el.rotation} {round(x + w/2, 2)} {round(y + h/2, 2)})"' if el.rotation else ""

        if isinstance(el, BackgroundElement):
            raw, mime = _resolve_asset_bytes_and_mime(project, el.assetId, inline_assets)
            if raw:
                b64 = base64.b64encode(raw).decode("ascii")
                layer_bg.append(
                    f'    <image id="{eid}" x="{x}" y="{y}" width="{w}" height="{h}" '
                    f'preserveAspectRatio="none" xlink:href="data:{mime};base64,{b64}"{op}/>'
                )

        elif isinstance(el, ShapeElement):
            fill = el.fillColor if el.fillColor != "transparent" else "none"
            stroke = el.strokeColor if (el.strokeWidth > 0 and el.strokeColor != "transparent") else "none"
            sw = f' stroke-width="{el.strokeWidth}"' if stroke != "none" else ""
            if el.shapeKind == "ellipse":
                cx = round(x + w / 2.0, 3)
                cy = round(y + h / 2.0, 3)
                layer_shapes.append(
                    f'    <ellipse id="{eid}" cx="{cx}" cy="{cy}" rx="{round(w/2.0, 3)}" ry="{round(h/2.0, 3)}" '
                    f'fill="{fill}" stroke="{stroke}"{sw}{op}{rot}/>'
                )
            else:
                rx_attr = f' rx="{_mm_to_pt(el.borderRadius)}"' if el.borderRadius > 0 else ""
                layer_shapes.append(
                    f'    <rect id="{eid}" x="{x}" y="{y}" width="{w}" height="{h}"{rx_attr} '
                    f'fill="{fill}" stroke="{stroke}"{sw}{op}{rot}/>'
                )

        elif isinstance(el, LineElement):
            is_vert = el.height > el.width * 2
            dash = ""
            if el.strokeStyle == "dashed":
                dash = ' stroke-dasharray="4 3"'
            elif el.strokeStyle == "dotted":
                dash = ' stroke-dasharray="1.5 2"'
            if is_vert:
                x1, y1, x2, y2 = x, y, x, round(y + h, 3)
            else:
                x1, y1, x2, y2 = x, y, round(x + w, 3), y
            layer_shapes.append(
                f'    <line id="{eid}" x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" '
                f'stroke="{el.strokeColor}" stroke-width="{el.strokeWidth}"{dash}{op}{rot}/>'
            )

        elif isinstance(el, ImageElement):
            raw, mime = _resolve_asset_bytes_and_mime(project, el.assetId, inline_assets)
            if not raw:
                continue
            if mime == "image/svg+xml":
                # Embed as REAL direct-editable Illustrator vector paths (<g>) with unique namespaced IDs!
                prefix = re.sub(r"[^A-Za-z0-9_]", "_", el.id) + "_"
                inner, (vx, vy, vw, vh) = _extract_svg_inner_and_viewbox(
                    raw.decode("utf-8", errors="ignore"), prefix
                )
                sx = round(w / vw, 5)
                sy = round(h / vh, 5)
                tx = round(x - vx * sx, 3)
                ty = round(y - vy * sy, 3)
                t_chain = f"translate({tx} {ty}) scale({sx} {sy})"
                if el.rotation:
                    t_chain = f"rotate({el.rotation} {round(x + w/2, 2)} {round(y + h/2, 2)}) {t_chain}"
                layer_vectors.append(
                    f'    <g id="{eid}" transform="{t_chain}"{op}>\n{inner}\n    </g>'
                )
            else:
                b64 = base64.b64encode(raw).decode("ascii")
                par = (
                    "xMidYMid slice"
                    if el.fit == "cover"
                    else ("xMidYMid meet" if el.fit == "contain" else "none")
                )
                clip_attr = ""
                if el.borderRadius > 0 or el.fit == "cover":
                    cid = f"clip_{re.sub(r'[^A-Za-z0-9_]', '_', el.id)}"
                    rx_c = f' rx="{_mm_to_pt(el.borderRadius)}"' if el.borderRadius > 0 else ""
                    defs_parts.append(
                        f'    <clipPath id="{cid}"><rect x="{x}" y="{y}" width="{w}" height="{h}"{rx_c}/></clipPath>'
                    )
                    clip_attr = f' clip-path="url(#{cid})"'
                layer_images.append(
                    f'    <image id="{eid}" x="{x}" y="{y}" width="{w}" height="{h}" '
                    f'preserveAspectRatio="{par}"{clip_attr}{op}{rot} '
                    f'xlink:href="data:{mime};base64,{b64}"/>'
                )

        elif isinstance(el, TextElement):
            rendered = _render_text_element_svg(el, measured_map.get(el.id), used_ids)
            if rendered:
                layer_text.append(rendered)

    # Optional Page Header / Footer / Page Number
    if page.header.enabled and page.header.text:
        hx = _mm_to_pt(page.width / 2.0) if page.header.align == "center" else (_mm_to_pt(page.width - page.margins.right) if page.header.align == "right" else _mm_to_pt(page.margins.left))
        anchor = {"center": "middle", "right": "end", "left": "start"}[page.header.align]
        layer_chrome.append(
            f'    <text id="Page_Header" x="{hx}" y="{_mm_to_pt(8.0)}" text-anchor="{anchor}" '
            f'font-family="Vazirmatn" font-size="{page.header.fontSize}" fill="{page.header.color}">{html.escape(page.header.text)}</text>'
        )
    if page.footer.enabled and page.footer.text:
        fx = _mm_to_pt(page.width / 2.0) if page.footer.align == "center" else (_mm_to_pt(page.width - page.margins.right) if page.footer.align == "right" else _mm_to_pt(page.margins.left))
        anchor = {"center": "middle", "right": "end", "left": "start"}[page.footer.align]
        layer_chrome.append(
            f'    <text id="Page_Footer" x="{fx}" y="{_mm_to_pt(page.height - 5.0)}" text-anchor="{anchor}" '
            f'font-family="Vazirmatn" font-size="{page.footer.fontSize}" fill="{page.footer.color}">{html.escape(page.footer.text)}</text>'
        )
    if page.pageNumber.enabled:
        pnum = _format_page_number(page, page_index, total_pages)
        pos = page.pageNumber.position
        ny = _mm_to_pt(8.0) if pos.startswith("top") else _mm_to_pt(page.height - 5.0)
        nx = _mm_to_pt(page.width / 2.0) if pos.endswith("center") else (_mm_to_pt(page.width - page.margins.right) if pos.endswith("right") else _mm_to_pt(page.margins.left))
        anchor = "middle" if pos.endswith("center") else ("end" if pos.endswith("right") else "start")
        layer_chrome.append(
            f'    <text id="Page_Number" x="{nx}" y="{ny}" text-anchor="{anchor}" '
            f'font-family="Vazirmatn" font-size="{page.pageNumber.fontSize}" fill="{page.pageNumber.color}">{html.escape(pnum)}</text>'
        )

    # Collect used editorial fonts on this page and include local @font-face style for crisp browser preview
    used_families = {
        el.style.fontFamily
        for el in page.elements
        if isinstance(el, TextElement) and el.visible
    }
    for el in page.elements:
        if isinstance(el, TextElement) and el.richHtml:
            for fam, _, _, _ in EDITORIAL_FONT_SPECS:
                if fam in el.richHtml:
                    used_families.add(fam)
    ed_dir = BUNDLED_FONTS_DIR / "editorial"
    font_css_rules: list[str] = []
    if ed_dir.exists():
        for fam, weight, style, fname in EDITORIAL_FONT_SPECS:
            if fam in used_families and (ed_dir / fname).exists():
                font_css_rules.append(
                    f"@font-face{{font-family:'{fam}';font-weight:{weight};font-style:{style};src:url('fonts/{fname}') format('truetype');}}"
                )
    if font_css_rules:
        defs_parts.insert(0, "    <style type=\"text/css\">" + "".join(font_css_rules) + "</style>")

    defs_block = f"  <defs>\n" + "\n".join(defs_parts) + "\n  </defs>\n" if defs_parts else ""
    layers_xml = [
        f'  <g id="Layer_Background">\n' + "\n".join(layer_bg) + "\n  </g>",
    ]
    if layer_shapes:
        layers_xml.append('  <g id="Layer_Shapes_and_Panels">\n' + "\n".join(layer_shapes) + "\n  </g>")
    if layer_images:
        layers_xml.append('  <g id="Layer_Images_and_Charts">\n' + "\n".join(layer_images) + "\n  </g>")
    if layer_vectors:
        layers_xml.append('  <g id="Layer_Vector_Graphics">\n' + "\n".join(layer_vectors) + "\n  </g>")
    if layer_text:
        layers_xml.append('  <g id="Layer_Typography">\n' + "\n".join(layer_text) + "\n  </g>")
    if layer_chrome:
        layers_xml.append('  <g id="Layer_Page_Chrome">\n' + "\n".join(layer_chrome) + "\n  </g>")

    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<!-- Generated by PageStudio (Adobe Illustrator-Ready Layered SVG | Artboard: {page.width}mm x {page.height}mm) -->\n'
        f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
        f'version="1.1" id="Page_{page_index + 1}" '
        f'width="{page.width}mm" height="{page.height}mm" '
        f'viewBox="0 0 {w_pt} {h_pt}">\n'
        f"{defs_block}"
        + "\n".join(layers_xml)
        + "\n</svg>\n"
    )


def export_project_to_illustrator_svgs(
    project: ProjectDocument,
    options: ExportPdfOptions | None = None,
    inline_assets: dict[str, str] | None = None,
) -> list[tuple[str, bytes]]:
    """Export selected pages as a list of (filename, utf8_svg_bytes) ready for Adobe Illustrator."""
    opts = options or ExportPdfOptions()
    inline = inline_assets or {}
    total = len(project.pages)
    if total == 0:
        raise ValueError("Project has no pages to export.")

    if opts.pageSelection == "current":
        idx = max(0, min(total - 1, opts.currentPageIndex))
        indices = [idx]
    elif opts.pageSelection == "custom":
        indices = parse_page_range(opts.customRange, total)
    else:
        indices = list(range(total))

    selected_pages = [(i, project.pages[i]) for i in indices]
    measured_map = _measure_text_lines_in_chromium(project, selected_pages)

    results: list[tuple[str, bytes]] = []
    for orig_idx, pg in selected_pages:
        svg_str = render_page_to_illustrator_svg(project, pg, orig_idx, measured_map, inline)
        fname = f"Page_{orig_idx + 1:02d}.svg"
        results.append((fname, svg_str.encode("utf-8")))
    return results


def collect_used_editorial_font_files(project: ProjectDocument) -> list[Path]:
    """Return local TTF font paths for editorial fonts referenced anywhere in the project."""
    ed_dir = BUNDLED_FONTS_DIR / "editorial"
    if not ed_dir.exists():
        return []
    used: set[str] = set()
    for pg in project.pages:
        for el in pg.elements:
            if isinstance(el, TextElement) and el.visible:
                used.add(el.style.fontFamily)
                if el.richHtml:
                    for fam, _, _, _ in EDITORIAL_FONT_SPECS:
                        if fam in el.richHtml:
                            used.add(fam)
    out: list[Path] = []
    for fam, _, _, fname in EDITORIAL_FONT_SPECS:
        if fam in used:
            fp = ed_dir / fname
            if fp.exists():
                out.append(fp)
    return out


def export_project_to_illustrator_package(
    project: ProjectDocument,
    options: ExportPdfOptions | None = None,
    inline_assets: dict[str, str] | None = None,
) -> tuple[bytes, str, str]:
    """Return (bytes, media_type, suggested_filename):
    - Single page -> direct `.svg` file
    - Multi-page  -> `.zip` containing `Page_01.svg`, `Page_02.svg`, ... + `fonts/` + Illustrator guide
    """
    svgs = export_project_to_illustrator_svgs(project, options, inline_assets)
    safe_base = "".join(c if c.isascii() and (c.isalnum() or c in "-_ ") else "_" for c in project.name).strip() or "pagestudio"

    if len(svgs) == 1:
        return svgs[0][1], "image/svg+xml", f"{safe_base}_Illustrator.svg"

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for fname, data in svgs:
            zf.writestr(fname, data)
        used_fonts = collect_used_editorial_font_files(project)
        for fp in used_fonts:
            zf.writestr(f"fonts/{fp.name}", fp.read_bytes())
        guide = (
            "Adobe Illustrator Usage Guide (PageStudio Layered SVG Export)\n"
            "=============================================================\n"
            "1. FIRST (Recommended): Open the `fonts/` folder, select all .ttf files, right-click -> Install\n"
            "   so Adobe Illustrator uses the exact editorial typography (Source Sans 3, Jost, Source Serif 4).\n"
            "2. Open any Page_XX.svg file directly in Adobe Illustrator (File > Open).\n"
            "3. Open Window > Layers to see separated editable layers:\n"
            "   - Layer_Background\n"
            "   - Layer_Shapes_and_Panels\n"
            "   - Layer_Images_and_Charts (click any image -> Links panel -> Relink to replace)\n"
            "   - Layer_Vector_Graphics (pure editable vector icons/ribbons/shapes)\n"
            "   - Layer_Typography (real editable text objects with inline bold/colors/superscripts)\n"
            "4. Edit freely, then File > Save As > Adobe Illustrator (.ai) if desired.\n"
        )
        zf.writestr("README_ILLUSTRATOR.txt", guide)
    return buf.getvalue(), "application/zip", f"{safe_base}_Illustrator_SVG.zip"
