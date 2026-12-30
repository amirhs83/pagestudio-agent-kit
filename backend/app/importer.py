from __future__ import annotations

import io
import math
import re
import subprocess
import tempfile
import unicodedata
import uuid
from pathlib import Path
from typing import Any, Optional

import pymupdf as fitz  # PyMuPDF
from PIL import Image

from .capabilities import check_ms_word_windows, find_libreoffice, find_tesseract
from .config import PAPER_SIZES_MM, PT_TO_MM, detect_paper_preset
from .fonts_service import get_bundled_fonts, map_pdf_font_name
from .models import (
    AssetRecord,
    BackgroundElement,
    CropBox,
    ImageElement,
    ImportReport,
    ImportWarning,
    LineElement,
    PageElement,
    PageMargins,
    PageModel,
    ProjectDocument,
    ShapeElement,
    SourceElementMeta,
    SourceFileInfo,
    TextElement,
    TextStyle,
)
from .storage import compute_sha256, save_asset_bytes, save_project_document, utc_now_iso

RTL_CHAR_RE = re.compile(r"[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]")
LTR_CHAR_RE = re.compile(r"[A-Za-z]")
LTR_ALNUM_RE = re.compile(r"[A-Za-z0-9]")
PRES_FORM_RE = re.compile(r"[\uFB50-\uFDFF\uFE70-\uFEFF]")
RTL_WORD_RE = re.compile(r"[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]{2,}")
VISUAL_RTL_TOKEN_RE = re.compile(
    r"https?://\S+|\u200c|\s+|[^\s\u200c()\[\]{}:.،؛؟!«»]+|[()\[\]{}:.،؛؟!«»]"
)


def _is_ltr_token(tok: str) -> bool:
    return bool(LTR_ALNUM_RE.search(tok)) and not bool(RTL_CHAR_RE.search(tok))


def visual_rtl_line_to_logical(line: str) -> str:
    """Convert visual left-to-right PDF line containing Persian/Arabic into logical Unicode RTL order.
    Preserves LTR phrases (e.g. 'Chromium Print Engine', 'PDF/A-2b', URLs) and ZWNJ (\u200c) cleanly.
    """
    if not line or not RTL_CHAR_RE.search(line):
        return line
    rtl_chars = len(RTL_CHAR_RE.findall(line))
    ltr_chars = len(LTR_CHAR_RE.findall(line))
    rtl_words = len(RTL_WORD_RE.findall(line))
    has_leading_rtl_punct = bool(re.search(r"(?:^|\s)[.،:؛)!?][\u0600-\u06FF]", line))

    should_reorder = rtl_chars >= 2 and (
        rtl_chars >= ltr_chars * 0.45 or rtl_words >= 2 or has_leading_rtl_punct
    )
    if not should_reorder:
        return line

    tokens = VISUAL_RTL_TOKEN_RE.findall(line)
    units: list[str] = []
    i = 0
    while i < len(tokens):
        if _is_ltr_token(tokens[i]):
            island = [tokens[i]]
            j = i + 1
            while j < len(tokens):
                if tokens[j].isspace() or tokens[j] in ("-", "/", ".", ":", "_"):
                    if j + 1 < len(tokens) and _is_ltr_token(tokens[j + 1]):
                        island.append(tokens[j])
                        island.append(tokens[j + 1])
                        j += 2
                        continue
                elif _is_ltr_token(tokens[j]):
                    island.append(tokens[j])
                    j += 1
                    continue
                break
            units.append("".join(island))
            i = j
        else:
            units.append(tokens[i])
            i += 1
    units.reverse()
    out = "".join(units).strip()
    return re.sub(r" {2,}", " ", out)


def detect_text_direction(text: str, default: str = "rtl") -> str:
    rtl_count = len(RTL_CHAR_RE.findall(text))
    ltr_count = len(LTR_CHAR_RE.findall(text))
    if rtl_count == 0 and ltr_count == 0:
        return default
    # Follow Unicode UAX #9 heuristic: if text starts with a strong RTL character and has meaningful RTL content, it is RTL.
    # Otherwise compare weighted counts (Persian documents often embed long English technical terms/URLs).
    for ch in text:
        if RTL_CHAR_RE.match(ch):
            if rtl_count >= 2:
                return "rtl"
            break
        if LTR_CHAR_RE.match(ch):
            if rtl_count / max(1, rtl_count + ltr_count) < 0.35:
                return "ltr"
            break
    return "rtl" if rtl_count * 1.25 >= ltr_count else "ltr"


def normalize_extracted_persian(text: str) -> str:
    """Normalize Arabic Presentation Forms to logical Unicode while strictly preserving ZWNJ (\u200c)."""
    if not text:
        return text
    if not PRES_FORM_RE.search(text):
        return text
    # Normalize presentation form chars individually so ZWNJ and spacing remain intact
    out: list[str] = []
    for ch in text:
        if PRES_FORM_RE.match(ch):
            norm = unicodedata.normalize("NFKC", ch)
            out.append(norm)
        else:
            out.append(ch)
    cleaned = "".join(out)
    # Standardize Arabic Yeh/Kaf in Persian contexts when derived from presentation forms
    cleaned = cleaned.replace("\u064a", "\u06cc").replace("\u0643", "\u06a9")
    return cleaned


def _int_color_to_hex(color_int: int) -> str:
    r = (color_int >> 16) & 0xFF
    g = (color_int >> 8) & 0xFF
    b = color_int & 0xFF
    return f"#{r:02x}{g:02x}{b:02x}"


def _rgb_tuple_to_hex(rgb: Any, default: str = "#000000") -> str:
    if not rgb:
        return default
    if isinstance(rgb, (list, tuple)):
        if len(rgb) == 1:
            v = int(max(0, min(1, float(rgb[0]))) * 255)
            return f"#{v:02x}{v:02x}{v:02x}"
        if len(rgb) >= 3:
            r = int(max(0, min(1, float(rgb[0]))) * 255)
            g = int(max(0, min(1, float(rgb[1]))) * 255)
            b = int(max(0, min(1, float(rgb[2]))) * 255)
            return f"#{r:02x}{g:02x}{b:02x}"
    return default


def _infer_alignment(
    line_bboxes: list[tuple[float, float, float, float]],
    block_bbox: tuple[float, float, float, float],
    page_width_pt: float,
    direction: str,
) -> str:
    bx0, _, bx1, _ = block_bbox
    block_w = max(1.0, bx1 - bx0)
    block_center = (bx0 + bx1) / 2.0
    page_center = page_width_pt / 2.0

    # Single-line centered heading check
    if len(line_bboxes) == 1:
        if abs(block_center - page_center) < page_width_pt * 0.06 and block_w < page_width_pt * 0.8:
            return "center"
        return "right" if direction == "rtl" else "left"

    left_diffs = [abs(lb[0] - bx0) for lb in line_bboxes]
    right_diffs = [abs(bx1 - lb[2]) for lb in line_bboxes]
    center_diffs = [abs(((lb[0] + lb[2]) / 2.0) - block_center) for lb in line_bboxes]

    avg_left = sum(left_diffs) / len(left_diffs)
    avg_right = sum(right_diffs) / len(right_diffs)
    avg_center = sum(center_diffs) / len(center_diffs)

    # Check justified: most non-last lines touch both left & right edges
    if len(line_bboxes) >= 3:
        non_last_l = sum(left_diffs[:-1]) / (len(left_diffs) - 1)
        non_last_r = sum(right_diffs[:-1]) / (len(right_diffs) - 1)
        if non_last_l < 6.0 and non_last_r < 6.0 and block_w > page_width_pt * 0.45:
            return "justify"

    if avg_center < 5.0 and avg_center < avg_left and avg_center < avg_right:
        return "center"
    if avg_right < 5.0 and avg_right + 3.0 < avg_left:
        return "right"
    if avg_left < 5.0 and avg_left + 3.0 < avg_right:
        return "left"
    return "right" if direction == "rtl" else "left"


def _run_tesseract_ocr_on_image(
    img: Image.Image,
    page_width_mm: float,
    page_height_mm: float,
    page_id: str,
    z_start: int,
) -> tuple[list[TextElement], int]:
    """Run local Tesseract CLI OCR with per-block confidence reporting."""
    tess_exe, langs = find_tesseract()
    if not tess_exe:
        return [], 0

    lang_arg = "fas+eng" if "fas" in langs else ("eng" if "eng" in langs else (langs[0] if langs else "eng"))
    with tempfile.TemporaryDirectory() as tmpdir:
        img_path = Path(tmpdir) / "page.png"
        out_base = Path(tmpdir) / "ocr"
        img.save(img_path, format="PNG")
        res = subprocess.run(
            [tess_exe, str(img_path), str(out_base), "-l", lang_arg, "tsv"],
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
        tsv_path = Path(f"{out_base}.tsv")
        if res.returncode != 0 or not tsv_path.exists():
            return [], 0

        lines_tsv = tsv_path.read_text(encoding="utf-8", errors="replace").splitlines()
        if len(lines_tsv) < 2:
            return [], 0

        blocks: dict[tuple[int, int], list[dict[str, Any]]] = {}
        for row in lines_tsv[1:]:
            cols = row.split("\t")
            if len(cols) < 12:
                continue
            text = cols[11].strip()
            if not text:
                continue
            try:
                conf = float(cols[10])
                left = int(cols[6])
                top = int(cols[7])
                width = int(cols[8])
                height = int(cols[9])
                key = (int(cols[2]), int(cols[3]))  # block_num, par_num
            except ValueError:
                continue
            blocks.setdefault(key, []).append(
                {"text": text, "conf": conf, "l": left, "t": top, "w": width, "h": height}
            )

        elements: list[TextElement] = []
        low_conf_count = 0
        img_w, img_h = img.size
        sx = page_width_mm / max(1, img_w)
        sy = page_height_mm / max(1, img_h)

        z = z_start
        for idx, (_, words) in enumerate(blocks.items(), start=1):
            content = " ".join(w["text"] for w in words).strip()
            if not content:
                continue
            avg_conf = sum(max(0.0, w["conf"]) for w in words) / len(words)
            needs_review = avg_conf < 80.0
            if needs_review:
                low_conf_count += 1
            x0 = min(w["l"] for w in words) * sx
            y0 = min(w["t"] for w in words) * sy
            x1 = max(w["l"] + w["w"] for w in words) * sx
            y1 = max(w["t"] + w["h"] for w in words) * sy
            avg_word_h_mm = (sum(w["h"] for w in words) / len(words)) * sy
            font_pt = max(8.0, min(36.0, round(avg_word_h_mm / PT_TO_MM * 0.85, 1)))
            direction = detect_text_direction(content)

            elements.append(
                TextElement(
                    id=f"el-{uuid.uuid4().hex[:10]}",
                    pageId=page_id,
                    name=f"متن OCR {idx}",
                    x=round(x0, 2),
                    y=round(y0, 2),
                    width=round(max(12.0, x1 - x0 + 2.0), 2),
                    height=round(max(6.0, y1 - y0 + 2.0), 2),
                    zIndex=z,
                    content=content,
                    style=TextStyle(
                        fontFamily="Vazirmatn" if direction == "rtl" else "Inter",
                        fontSize=font_pt,
                        textAlign="right" if direction == "rtl" else "left",
                        direction=direction,  # type: ignore[arg-type]
                    ),
                    sourceMeta=SourceElementMeta(
                        origin="ocr",
                        ocrConfidence=round(avg_conf, 1),
                        needsReview=needs_review,
                        note=f"Local Tesseract OCR ({lang_arg}) — confidence {avg_conf:.0f}%",
                    ),
                )
            )
            z += 1
        return elements, low_conf_count


def _build_clean_background_layer(
    source_doc: fitz.Document,
    page_index: int,
    text_bboxes_pt: list[tuple[float, float, float, float]],
    image_bboxes_pt: list[tuple[float, float, float, float]],
) -> Optional[bytes]:
    """Create a non-destructive background PNG with extracted text & images stripped (no white boxes!)."""
    tmp_doc = fitz.open()
    try:
        tmp_doc.insert_pdf(source_doc, from_page=page_index, to_page=page_index)
        page = tmp_doc[0]
        # Strip extracted text & extracted images cleanly from the content stream without painting white rectangles
        for tb in text_bboxes_pt:
            rect = fitz.Rect(tb)
            if not rect.is_empty:
                page.add_redact_annot(rect, fill=False)
        for ib in image_bboxes_pt:
            rect = fitz.Rect(ib)
            if not rect.is_empty:
                page.add_redact_annot(rect, fill=False)

        page.apply_redactions(
            images=fitz.PDF_REDACT_IMAGE_REMOVE,
            graphics=fitz.PDF_REDACT_LINE_ART_NONE,
        )
        pix = page.get_pixmap(dpi=150, alpha=True)
        img = Image.frombytes("RGBA", (pix.width, pix.height), pix.samples)
        # Check if anything non-transparent/non-white actually remains
        extrema = img.getextrema()
        alpha_max = extrema[3][1]
        if alpha_max == 0:
            return None
        # Check if pixels are all pure white/transparent
        rgb_img = img.convert("RGB")
        bbox = rgb_img.point(lambda p: 255 if p < 250 else 0).getbbox()
        if bbox is None:
            return None
        out = io.BytesIO()
        img.save(out, format="PNG")
        return out.getvalue()
    except Exception:
        return None
    finally:
        tmp_doc.close()


def _extract_pdf_image_bytes(doc: fitz.Document, xref: int) -> tuple[bytes, str, str, int, int] | None:
    """Extract embedded PDF image preserving original bytes and PNG alpha mask when present."""
    try:
        base = doc.extract_image(xref)
        if not base or not base.get("image"):
            return None
        smask = int(base.get("smask") or 0)
        ext = str(base.get("ext") or "png").lower()
        img_bytes: bytes = base["image"]
        width = int(base.get("width") or 0)
        height = int(base.get("height") or 0)

        if smask > 0:
            pix_rgb = fitz.Pixmap(doc, xref)
            if pix_rgb.n - pix_rgb.alpha > 3:
                pix_rgb = fitz.Pixmap(fitz.csRGB, pix_rgb)
            pix_mask = fitz.Pixmap(doc, smask)
            pix_rgba = fitz.Pixmap(pix_rgb, pix_mask)
            img_bytes = pix_rgba.tobytes("png")
            ext = "png"
            width, height = pix_rgba.width, pix_rgba.height
        elif ext in ("jpx", "jb2", "bmp", "tiff"):
            # Convert non-web-native PDF image formats to lossless PNG
            pil_im = Image.open(io.BytesIO(img_bytes))
            out = io.BytesIO()
            pil_im.save(out, format="PNG")
            img_bytes = out.getvalue()
            ext = "png"
            width, height = pil_im.size

        mime = "image/jpeg" if ext in ("jpg", "jpeg") else f"image/{ext}"
        return img_bytes, ext, mime, width, height
    except Exception:
        return None


def import_pdf_bytes(
    pdf_bytes: bytes,
    filename: str,
    project_name: Optional[str] = None,
    run_ocr_if_scanned: bool = True,
    source_override_bytes: Optional[bytes] = None,
    source_override_filename: Optional[str] = None,
    source_override_mime: Optional[str] = None,
    engine_label: str = "PyMuPDF (fitz) Hybrid Structural Extractor",
    extra_warnings: Optional[list[ImportWarning]] = None,
) -> ProjectDocument:
    project_id = f"proj-{uuid.uuid4().hex[:12]}"
    now = utc_now_iso()
    assets: dict[str, AssetRecord] = {}
    warnings: list[ImportWarning] = list(extra_warnings or [])

    # 1. Preserve untouched original source
    orig_bytes = source_override_bytes if source_override_bytes is not None else pdf_bytes
    orig_name = source_override_filename or filename
    orig_mime = source_override_mime or "application/pdf"
    src_asset, _ = save_asset_bytes(
        project_id,
        orig_bytes,
        orig_name,
        kind="source-document",
        mime_type=orig_mime,
    )
    assets[src_asset.id] = src_asset
    source_info = SourceFileInfo(
        filename=orig_name,
        mimeType=orig_mime,
        sizeBytes=len(orig_bytes),
        sha256=compute_sha256(orig_bytes),
        assetId=src_asset.id,
    )

    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    pages: list[PageModel] = []
    detected_fonts_set: set[str] = set()
    missing_fonts_set: set[str] = set()
    total_text_blocks = 0
    total_images = 0
    total_shapes = 0
    total_tables = 0
    total_backgrounds = 0
    ocr_applied = False
    ocr_low_conf_total = 0
    scanned_pages = 0
    thumbnail_asset_id: Optional[str] = None

    try:
        for p_idx in range(len(doc)):
            page = doc[p_idx]
            page_id = f"page-{uuid.uuid4().hex[:10]}"
            w_pt = float(page.rect.width)
            h_pt = float(page.rect.height)
            w_mm = round(w_pt * PT_TO_MM, 2)
            h_mm = round(h_pt * PT_TO_MM, 2)
            preset, orientation = detect_paper_preset(w_mm, h_mm)

            # Render untouched reference preview of original page
            preview_pix = page.get_pixmap(dpi=144, alpha=False)
            preview_png = preview_pix.tobytes("png")
            preview_asset, _ = save_asset_bytes(
                project_id,
                preview_png,
                f"page_{p_idx + 1}_preview.png",
                kind="source-preview",
                mime_type="image/png",
                width=preview_pix.width,
                height=preview_pix.height,
            )
            assets[preview_asset.id] = preview_asset
            if p_idx == 0:
                thumbnail_asset_id = preview_asset.id

            elements: list[PageElement] = []
            z_counter = 10

            # Extract page hyperlinks for matching with text blocks
            page_links: list[tuple[fitz.Rect, str]] = []
            for lk in page.get_links() or []:
                uri = lk.get("uri")
                lrect = lk.get("from")
                if uri and lrect:
                    page_links.append((fitz.Rect(lrect), str(uri)))

            # Pre-read drawings so table cells can inherit their real background fill & borders
            raw_drawings = page.get_drawings() or []

            # 1) Tables detection (PyMuPDF find_tables) with per-cell fill + isolated clipped text extraction
            table_cell_rects: list[fitz.Rect] = []
            try:
                tf = page.find_tables()
                tables = list(tf.tables) if tf and getattr(tf, "tables", None) else []
                total_tables += len(tables)
                for t_idx, tbl in enumerate(tables, start=1):
                    for c_idx, cell_bbox in enumerate(tbl.cells or []):
                        if not cell_bbox:
                            continue
                        crect = fitz.Rect(cell_bbox)
                        if crect.width < 4 or crect.height < 4:
                            continue
                        table_cell_rects.append(crect)

                        # Match any filled drawing overlapping this table cell
                        cell_fill = "#ffffff"
                        cell_stroke = "#94a3b8"
                        cell_sw = 0.6
                        for dr in raw_drawings:
                            drect = dr.get("rect")
                            if not drect:
                                continue
                            if (
                                abs(drect.x0 - crect.x0) < 3
                                and abs(drect.y0 - crect.y0) < 3
                                and abs(drect.x1 - crect.x1) < 3
                                and abs(drect.y1 - crect.y1) < 3
                            ):
                                if dr.get("fill") is not None:
                                    cell_fill = _rgb_tuple_to_hex(dr.get("fill"), "#ffffff")
                                if dr.get("color") is not None:
                                    cell_stroke = _rgb_tuple_to_hex(dr.get("color"), "#94a3b8")
                                if dr.get("width"):
                                    cell_sw = max(0.4, round(float(dr.get("width")), 2))
                                break

                        elements.append(
                            ShapeElement(
                                id=f"el-{uuid.uuid4().hex[:10]}",
                                pageId=page_id,
                                name=f"سلول جدول {t_idx}-{c_idx + 1}",
                                shapeKind="table-cell",
                                x=round(crect.x0 * PT_TO_MM, 2),
                                y=round(crect.y0 * PT_TO_MM, 2),
                                width=round(crect.width * PT_TO_MM, 2),
                                height=round(crect.height * PT_TO_MM, 2),
                                zIndex=z_counter,
                                fillColor=cell_fill,
                                strokeColor=cell_stroke,
                                strokeWidth=cell_sw,
                                sourceMeta=SourceElementMeta(
                                    origin="pdf-table",
                                    tableMeta={"tableIndex": t_idx, "cellIndex": c_idx},
                                ),
                            )
                        )
                        z_counter += 1
                        total_shapes += 1

                        # Extract cell text strictly clipped to this cell so columns never merge
                        cdict = page.get_text("dict", clip=crect, flags=fitz.TEXTFLAGS_TEXT)
                        cell_lines: list[str] = []
                        cell_spans: list[dict[str, Any]] = []
                        for cb in cdict.get("blocks", []):
                            if cb.get("type") != 0:
                                continue
                            for cln in cb.get("lines") or []:
                                cspans = cln.get("spans") or []
                                raw_c = "".join(str(s.get("text", "")) for s in cspans)
                                norm_c = visual_rtl_line_to_logical(normalize_extracted_persian(raw_c)).strip()
                                if norm_c:
                                    cell_lines.append(norm_c)
                                    cell_spans.extend(s for s in cspans if str(s.get("text", "")).strip())
                        cell_text = "\n".join(cell_lines).strip()
                        if cell_text and cell_spans:
                            dom_s = max(cell_spans, key=lambda s: len(str(s.get("text", "")).strip()))
                            raw_f = str(dom_s.get("font") or "")
                            if raw_f:
                                detected_fonts_set.add(raw_f.split("+")[-1])
                            c_dir = detect_text_direction(cell_text)
                            mapped_f, is_miss = map_pdf_font_name(raw_f, c_dir == "rtl")
                            if is_miss and raw_f:
                                missing_fonts_set.add(raw_f.split("+")[-1])
                            c_flags = int(dom_s.get("flags") or 0)
                            c_bold = bool(c_flags & 16) or ("bold" in raw_f.lower())
                            c_size = round(max(6.0, float(dom_s.get("size") or 10.5)), 1)
                            c_color = _int_color_to_hex(int(dom_s.get("color") or 0))
                            elements.append(
                                TextElement(
                                    id=f"el-{uuid.uuid4().hex[:10]}",
                                    pageId=page_id,
                                    name=f"متن جدول {t_idx}-{c_idx + 1}",
                                    x=round(crect.x0 * PT_TO_MM + 1.0, 2),
                                    y=round(crect.y0 * PT_TO_MM + 0.8, 2),
                                    width=round(max(6.0, crect.width * PT_TO_MM - 2.0), 2),
                                    height=round(max(4.0, crect.height * PT_TO_MM - 1.6), 2),
                                    zIndex=z_counter + 100,
                                    content=cell_text,
                                    style=TextStyle(
                                        fontFamily=mapped_f,
                                        fontSize=c_size,
                                        fontWeight=700 if c_bold else 400,
                                        color=c_color,
                                        lineHeight=1.35,
                                        textAlign="center",
                                        direction=c_dir,  # type: ignore[arg-type]
                                        verticalAlign="middle",
                                        paddingTop=0.3,
                                        paddingRight=0.6,
                                        paddingBottom=0.3,
                                        paddingLeft=0.6,
                                    ),
                                    sourceMeta=SourceElementMeta(
                                        origin="pdf-table",
                                        originalFont=raw_f.split("+")[-1] if raw_f else None,
                                        missingFont=is_miss,
                                    ),
                                )
                            )
                            z_counter += 1
                            total_text_blocks += 1
            except Exception:
                pass

            # 2) Vector drawings (clean rectangles & lines → editable; complex paths → hybrid background)
            complex_drawings = 0
            try:
                drawings = raw_drawings
                for d_idx, dr in enumerate(drawings):
                    rect = dr.get("rect")
                    if not rect or rect.is_empty:
                        continue
                    # Skip full-page white background fill rectangles
                    if rect.width >= w_pt * 0.97 and rect.height >= h_pt * 0.97:
                        fill = dr.get("fill")
                        if fill and all(c > 0.96 for c in fill[:3]):
                            continue
                    # Skip drawing if it duplicates a detected table cell border
                    if any(abs(rect.x0 - tc.x0) < 2 and abs(rect.y0 - tc.y0) < 2 and abs(rect.x1 - tc.x1) < 2 and abs(rect.y1 - tc.y1) < 2 for tc in table_cell_rects):
                        continue

                    items = dr.get("items") or []
                    is_simple_rect = len(items) == 1 and items[0][0] == "re"
                    is_simple_line = len(items) == 1 and items[0][0] == "l" and (rect.height < 2.5 or rect.width < 2.5)

                    if is_simple_rect and rect.width >= 3 and rect.height >= 3:
                        fill_hex = _rgb_tuple_to_hex(dr.get("fill"), "transparent") if dr.get("fill") is not None else "transparent"
                        stroke_hex = _rgb_tuple_to_hex(dr.get("color"), "transparent") if dr.get("color") is not None else "transparent"
                        if fill_hex == "transparent" and stroke_hex == "transparent":
                            continue
                        sw = float(dr.get("width") or 0.75) if stroke_hex != "transparent" else 0.0
                        elements.append(
                            ShapeElement(
                                id=f"el-{uuid.uuid4().hex[:10]}",
                                pageId=page_id,
                                name=f"مستطیل {d_idx + 1}",
                                shapeKind="rectangle",
                                x=round(rect.x0 * PT_TO_MM, 2),
                                y=round(rect.y0 * PT_TO_MM, 2),
                                width=round(rect.width * PT_TO_MM, 2),
                                height=round(rect.height * PT_TO_MM, 2),
                                zIndex=z_counter,
                                fillColor=fill_hex,
                                strokeColor=stroke_hex,
                                strokeWidth=round(sw, 2),
                                opacity=float(dr.get("fill_opacity") or dr.get("stroke_opacity") or 1.0),
                                sourceMeta=SourceElementMeta(origin="pdf-vector"),
                            )
                        )
                        z_counter += 1
                        total_shapes += 1
                    elif is_simple_line and max(rect.width, rect.height) >= 6:
                        stroke_hex = _rgb_tuple_to_hex(dr.get("color"), "#374151")
                        sw = max(0.5, float(dr.get("width") or 1.0))
                        elements.append(
                            LineElement(
                                id=f"el-{uuid.uuid4().hex[:10]}",
                                pageId=page_id,
                                name=f"خط {d_idx + 1}",
                                x=round(rect.x0 * PT_TO_MM, 2),
                                y=round(rect.y0 * PT_TO_MM, 2),
                                width=round(max(2.0, rect.width * PT_TO_MM), 2),
                                height=round(max(0.8, rect.height * PT_TO_MM), 2),
                                zIndex=z_counter,
                                strokeColor=stroke_hex,
                                strokeWidth=round(sw, 2),
                                sourceMeta=SourceElementMeta(origin="pdf-vector"),
                            )
                        )
                        z_counter += 1
                        total_shapes += 1
                    else:
                        complex_drawings += 1
            except Exception:
                pass

            # 3) Embedded images extraction (preserving native pixels)
            image_infos = page.get_image_info(xrefs=True) or []
            extracted_image_bboxes_pt: list[tuple[float, float, float, float]] = []
            largest_image_coverage = 0.0
            seen_img_keys: set[tuple[int, int, int, int]] = set()
            extracted_images_for_page: list[ImageElement] = []

            for im_idx, info in enumerate(image_infos, start=1):
                xref = int(info.get("xref") or 0)
                bbox = info.get("bbox")
                if not xref or not bbox:
                    continue
                x0, y0, x1, y1 = [float(v) for v in bbox]
                iw_pt = x1 - x0
                ih_pt = y1 - y0
                if iw_pt < 4 or ih_pt < 4:
                    continue
                dedup_key = (xref, round(x0), round(y0), round(iw_pt))
                if dedup_key in seen_img_keys:
                    continue
                seen_img_keys.add(dedup_key)

                coverage = (iw_pt * ih_pt) / max(1.0, w_pt * h_pt)
                largest_image_coverage = max(largest_image_coverage, coverage)

                extracted = _extract_pdf_image_bytes(doc, xref)
                if not extracted:
                    continue
                img_bytes, ext, mime, nat_w, nat_h = extracted
                img_asset, _ = save_asset_bytes(
                    project_id,
                    img_bytes,
                    f"page_{p_idx + 1}_img_{im_idx}.{ext}",
                    kind="image",
                    mime_type=mime,
                    width=nat_w,
                    height=nat_h,
                )
                assets[img_asset.id] = img_asset
                extracted_image_bboxes_pt.append((x0, y0, x1, y1))

                img_el = ImageElement(
                    id=f"el-{uuid.uuid4().hex[:10]}",
                    pageId=page_id,
                    name=f"تصویر {im_idx}",
                    x=round(x0 * PT_TO_MM, 2),
                    y=round(y0 * PT_TO_MM, 2),
                    width=round(iw_pt * PT_TO_MM, 2),
                    height=round(ih_pt * PT_TO_MM, 2),
                    zIndex=z_counter,
                    assetId=img_asset.id,
                    originalAssetId=img_asset.id,
                    fit="fill",
                    naturalWidth=nat_w,
                    naturalHeight=nat_h,
                    sourceMeta=SourceElementMeta(origin="pdf-image"),
                )
                extracted_images_for_page.append(img_el)
                z_counter += 1

            # 4) Text blocks extraction (preserving whitespace/ZWNJ spans, reordering visual RTL, and merging paragraph lines)
            text_dict = page.get_text("dict", flags=fitz.TEXTFLAGS_TEXT)
            raw_blocks = [b for b in text_dict.get("blocks", []) if b.get("type") == 0]
            extracted_text_bboxes_pt: list[tuple[float, float, float, float]] = []
            page_char_count = 0

            # Flatten non-table lines first so split justified paragraph lines can be cleanly grouped
            extracted_lines: list[dict[str, Any]] = []
            for blk in raw_blocks:
                for ln in blk.get("lines") or []:
                    all_ln_spans = ln.get("spans") or []
                    if not all_ln_spans:
                        continue
                    lb = ln["bbox"]
                    lrect = fitz.Rect(lb)
                    lcenter = fitz.Point((lrect.x0 + lrect.x1) / 2.0, (lrect.y0 + lrect.y1) / 2.0)
                    # Skip lines already extracted inside detected table cells
                    if any(tc.contains(lcenter) for tc in table_cell_rects):
                        extracted_text_bboxes_pt.append((float(lb[0]), float(lb[1]), float(lb[2]), float(lb[3])))
                        page_char_count += sum(len(str(s.get("text", "")).strip()) for s in all_ln_spans)
                        continue

                    raw_line = "".join(str(s.get("text", "")) for s in all_ln_spans)
                    if not raw_line.strip():
                        continue
                    logical_line = visual_rtl_line_to_logical(normalize_extracted_persian(raw_line)).strip()
                    if not logical_line:
                        continue
                    non_ws_spans = [s for s in all_ln_spans if str(s.get("text", "")).strip()]
                    if not non_ws_spans:
                        continue
                    dom = max(non_ws_spans, key=lambda s: len(str(s.get("text", "")).strip()))
                    extracted_lines.append(
                        {
                            "text": logical_line,
                            "bbox": (float(lb[0]), float(lb[1]), float(lb[2]), float(lb[3])),
                            "spans": non_ws_spans,
                            "size": round(max(6.0, float(dom.get("size") or 12.0)), 1),
                            "font": str(dom.get("font") or ""),
                            "color": int(dom.get("color") or 0),
                            "flags": int(dom.get("flags") or 0),
                            "dir": detect_text_direction(logical_line),
                        }
                    )

            # Group consecutive lines belonging to the same paragraph
            extracted_lines.sort(key=lambda item: (round(item["bbox"][1], 1), item["bbox"][0]))
            para_groups: list[list[dict[str, Any]]] = []
            for item in extracted_lines:
                if not para_groups:
                    para_groups.append([item])
                    continue
                prev = para_groups[-1][-1]
                v_gap = item["bbox"][1] - prev["bbox"][3]
                same_style = (
                    abs(item["size"] - prev["size"]) <= 0.6
                    and item["color"] == prev["color"]
                    and bool(item["flags"] & 16) == bool(prev["flags"] & 16)
                    and item["dir"] == prev["dir"]
                )
                # Horizontal overlap check so two side-by-side columns never merge
                h_overlap = min(item["bbox"][2], prev["bbox"][2]) - max(item["bbox"][0], prev["bbox"][0]) > 10.0
                if same_style and h_overlap and -2.0 <= v_gap <= prev["size"] * 1.1:
                    para_groups[-1].append(item)
                else:
                    para_groups.append([item])

            for p_g_idx, grp in enumerate(para_groups, start=1):
                line_texts = [g["text"] for g in grp]
                line_bboxes = [g["bbox"] for g in grp]
                all_spans = [s for g in grp for s in g["spans"]]

                # Join soft-wrapped paragraph lines with space so user can freely reflow/edit!
                content = " ".join(line_texts).strip() if len(line_texts) > 1 else line_texts[0]
                if not content:
                    continue

                page_char_count += len(content)
                gx0 = min(lb[0] for lb in line_bboxes)
                gy0 = min(lb[1] for lb in line_bboxes)
                gx1 = max(lb[2] for lb in line_bboxes)
                gy1 = max(lb[3] for lb in line_bboxes)
                extracted_text_bboxes_pt.append((gx0, gy0, gx1, gy1))

                weighted_spans = sorted(
                    all_spans,
                    key=lambda s: len(str(s.get("text", "")).strip()),
                    reverse=True,
                )
                dom = weighted_spans[0]
                raw_font = str(dom.get("font") or "")
                if raw_font:
                    detected_fonts_set.add(raw_font.split("+")[-1])
                direction = detect_text_direction(content)
                mapped_font, is_missing = map_pdf_font_name(raw_font, direction == "rtl")
                if is_missing and raw_font:
                    missing_fonts_set.add(raw_font.split("+")[-1])

                font_size = round(max(6.0, float(dom.get("size") or 12.0)), 1)
                flags = int(dom.get("flags") or 0)
                is_bold = bool(flags & 16) or ("bold" in raw_font.lower())
                is_italic = bool(flags & 2) or ("italic" in raw_font.lower() or "oblique" in raw_font.lower())
                color_hex = _int_color_to_hex(int(dom.get("color") or 0))

                line_height = 1.45
                if len(line_bboxes) >= 2:
                    pitches = [
                        line_bboxes[i + 1][1] - line_bboxes[i][1]
                        for i in range(len(line_bboxes) - 1)
                        if line_bboxes[i + 1][1] > line_bboxes[i][1]
                    ]
                    if pitches:
                        avg_pitch = sum(pitches) / len(pitches)
                        line_height = round(max(1.15, min(2.4, avg_pitch / max(6.0, font_size))), 2)

                alignment = _infer_alignment(line_bboxes, (gx0, gy0, gx1, gy1), w_pt, direction)

                matched_href: Optional[str] = None
                grect = fitz.Rect(gx0, gy0, gx1, gy1)
                for lrect, uri in page_links:
                    if grect.intersects(lrect):
                        matched_href = uri
                        break

                pad_x = 1.2
                pad_y = 0.8
                el_x = max(0.0, round(gx0 * PT_TO_MM - pad_x, 2))
                el_y = max(0.0, round(gy0 * PT_TO_MM - pad_y, 2))
                el_w = min(w_mm - el_x, round((gx1 - gx0) * PT_TO_MM + pad_x * 2 + 4.5, 2))
                el_h = min(h_mm - el_y, round((gy1 - gy0) * PT_TO_MM + pad_y * 2 + 3.0, 2))

                elements.append(
                    TextElement(
                        id=f"el-{uuid.uuid4().hex[:10]}",
                        pageId=page_id,
                        name=f"بلوک متن {p_g_idx}",
                        x=el_x,
                        y=el_y,
                        width=max(8.0, el_w),
                        height=max(5.0, el_h),
                        zIndex=z_counter + 100,
                        content=content,
                        hyperlink=matched_href,
                        style=TextStyle(
                            fontFamily=mapped_font,
                            fontSize=font_size,
                            fontWeight=700 if is_bold else 400,
                            fontStyle="italic" if is_italic else "normal",
                            color=color_hex,
                            lineHeight=line_height,
                            textAlign=alignment,  # type: ignore[arg-type]
                            direction=direction,  # type: ignore[arg-type]
                            paddingTop=0.3,
                            paddingRight=0.6,
                            paddingBottom=0.3,
                            paddingLeft=0.6,
                        ),
                        sourceMeta=SourceElementMeta(
                            origin="pdf-text",
                            originalFont=raw_font.split("+")[-1] if raw_font else None,
                            missingFont=is_missing,
                        ),
                    )
                )
                z_counter += 1
                total_text_blocks += 1

            # 5) Check whether page is scanned vs hybrid vector
            is_scanned_page = page_char_count < 15 and largest_image_coverage > 0.65
            if is_scanned_page:
                scanned_pages += 1
                # Keep full scanned page cleanly as marked fixed background (never fake editability!)
                bg_asset = preview_asset
                elements.insert(
                    0,
                    BackgroundElement(
                        id=f"el-{uuid.uuid4().hex[:10]}",
                        pageId=page_id,
                        name="پس‌زمینه اسکن‌شده (ثابت)",
                        x=0.0,
                        y=0.0,
                        width=w_mm,
                        height=h_mm,
                        zIndex=0,
                        locked=True,
                        assetId=bg_asset.id,
                        isFlattened=True,
                        description="صفحه اسکن‌شده — برای جایگزینی بخش تصویری از ابزار انتخاب ناحیه استفاده کنید.",
                        sourceMeta=SourceElementMeta(
                            origin="scanned-fixed",
                            isFlattened=True,
                            needsReview=True,
                        ),
                    ),
                )
                total_backgrounds += 1

                if run_ocr_if_scanned:
                    tess_exe, tess_langs = find_tesseract()
                    if tess_exe:
                        pil_scan = Image.open(io.BytesIO(preview_png))
                        ocr_els, low_c = _run_tesseract_ocr_on_image(pil_scan, w_mm, h_mm, page_id, z_counter + 200)
                        if ocr_els:
                            elements.extend(ocr_els)
                            total_text_blocks += len(ocr_els)
                            ocr_applied = True
                            ocr_low_conf_total += low_c
                        if "fas" not in tess_langs:
                            warnings.append(
                                ImportWarning(
                                    code="OCR_NO_PERSIAN_MODEL",
                                    severity="warning",
                                    pageIndex=p_idx,
                                    messageFa="مدل زبان فارسی Tesseract (fas) نصب نیست؛ OCR بدون مدل فارسی اجرا شد.",
                                    messageEn="Local Tesseract Persian model (fas) is not installed.",
                                )
                            )
                    else:
                        warnings.append(
                            ImportWarning(
                                code="SCANNED_PAGE_NO_OCR",
                                severity="warning",
                                pageIndex=p_idx,
                                messageFa=f"صفحه {p_idx + 1} اسکن‌شده (تصویری) تشخیص داده شد و موتور OCR محلی Tesseract نصب نیست. صفحه به‌عنوان پس‌زمینه ثابت حفظ شد؛ می‌توانید متن اضافه کنید یا ناحیه تصویر را جایگزین نمایید.",
                                messageEn=f"Page {p_idx + 1} appears to be a scanned image and local Tesseract OCR is not installed. Kept as fixed background; you can add editable text overlays or replace image regions.",
                            )
                        )
            else:
                # Non-scanned page: add extracted independent images
                elements.extend(extracted_images_for_page)
                total_images += len(extracted_images_for_page)

                # Build clean non-destructive hybrid background layer if complex vector art remains
                if complex_drawings > 0:
                    bg_bytes = _build_clean_background_layer(
                        doc,
                        p_idx,
                        extracted_text_bboxes_pt,
                        extracted_image_bboxes_pt,
                    )
                    if bg_bytes:
                        bg_pil = Image.open(io.BytesIO(bg_bytes))
                        bg_asset, _ = save_asset_bytes(
                            project_id,
                            bg_bytes,
                            f"page_{p_idx + 1}_hybrid_bg.png",
                            kind="background",
                            mime_type="image/png",
                            width=bg_pil.width,
                            height=bg_pil.height,
                        )
                        assets[bg_asset.id] = bg_asset
                        elements.insert(
                            0,
                            BackgroundElement(
                                id=f"el-{uuid.uuid4().hex[:10]}",
                                pageId=page_id,
                                name="لایه گرافیکی پس‌زمینه (ترکیبی)",
                                x=0.0,
                                y=0.0,
                                width=w_mm,
                                height=h_mm,
                                zIndex=0,
                                locked=True,
                                assetId=bg_asset.id,
                                isFlattened=True,
                                description="گرافیک برداری پیچیده حفظ‌شده بدون تخریب متن‌ها و تصاویر قابل ویرایش",
                                sourceMeta=SourceElementMeta(
                                    origin="pdf-background",
                                    isFlattened=True,
                                ),
                            ),
                        )
                        total_backgrounds += 1

            # Estimate margins from content bounds
            content_els = [e for e in elements if e.type != "background"]
            if content_els:
                m_left = max(5.0, min(35.0, round(min(e.x for e in content_els), 1)))
                m_top = max(5.0, min(35.0, round(min(e.y for e in content_els), 1)))
                m_right = max(5.0, min(35.0, round(w_mm - max(e.x + e.width for e in content_els), 1)))
                m_bottom = max(5.0, min(35.0, round(h_mm - max(e.y + e.height for e in content_els), 1)))
                margins = PageMargins(top=m_top, right=m_right, bottom=m_bottom, left=m_left)
            else:
                margins = PageMargins()

            # Sort elements cleanly by zIndex
            elements.sort(key=lambda e: e.zIndex)

            pages.append(
                PageModel(
                    id=page_id,
                    index=p_idx,
                    name=f"صفحه {p_idx + 1}",
                    preset=preset,  # type: ignore[arg-type]
                    width=w_mm,
                    height=h_mm,
                    orientation=orientation,  # type: ignore[arg-type]
                    backgroundColor="#ffffff",
                    margins=margins,
                    sourcePreviewAssetId=preview_asset.id,
                    elements=elements,
                )
            )
    finally:
        doc.close()

    if missing_fonts_set:
        missing_list = sorted(missing_fonts_set)
        warnings.append(
            ImportWarning(
                code="MISSING_FONTS",
                severity="warning",
                messageFa=f"فونت‌های زیر در سیستم یافت نشدند و با فونت جایگزین نمایش داده می‌شوند ({', '.join(missing_list[:6])}). می‌توانید فایل فونت را در پروژه بارگذاری کنید.",
                messageEn=f"The following document fonts were not found locally ({', '.join(missing_list[:6])}). Fallback fonts are displayed; you can upload custom fonts in the project.",
                details=", ".join(missing_list),
            )
        )

    if ocr_low_conf_total > 0:
        warnings.append(
            ImportWarning(
                code="OCR_LOW_CONFIDENCE",
                severity="warning",
                messageFa=f"{ocr_low_conf_total} بلوک متن OCR با اطمینان پایین تشخیص داده شد و نیاز به بازبینی دستی دارد.",
                messageEn=f"{ocr_low_conf_total} OCR text blocks have low confidence and are marked for manual review.",
            )
        )

    # Quality score calculation
    quality_score = 96
    if scanned_pages == len(pages) and len(pages) > 0:
        quality_score = 62 if ocr_applied else 48
        quality_label = "scanned-fallback"
    elif scanned_pages > 0:
        quality_score = 76
        quality_label = "partial"
    else:
        if missing_fonts_set:
            quality_score -= min(14, len(missing_fonts_set) * 4)
        if total_backgrounds > 0:
            quality_score -= 4
        quality_label = "excellent" if quality_score >= 88 else "good"

    report = ImportReport(
        sourceFilename=orig_name,
        sourceFormat=Path(orig_name).suffix.lower().lstrip(".") or "pdf",
        engineUsed=engine_label,
        pageCount=len(pages),
        textBlockCount=total_text_blocks,
        imageCount=total_images,
        shapeCount=total_shapes,
        tableCount=total_tables,
        backgroundLayerCount=total_backgrounds,
        ocrApplied=ocr_applied,
        ocrLowConfidenceCount=ocr_low_conf_total,
        detectedFonts=sorted(detected_fonts_set),
        missingFonts=sorted(missing_fonts_set),
        qualityScore=max(20, min(100, quality_score)),
        qualityLabel=quality_label,  # type: ignore[arg-type]
        warnings=warnings,
    )

    # Infer default language from extracted text
    sample_text = " ".join(
        el.content for pg in pages[:3] for el in pg.elements if isinstance(el, TextElement)
    )[:1000]
    default_lang = "fa" if detect_text_direction(sample_text, "rtl") == "rtl" else "en"

    project = ProjectDocument(
        id=project_id,
        name=project_name or Path(orig_name).stem,
        createdAt=now,
        updatedAt=now,
        defaultLanguage=default_lang,  # type: ignore[arg-type]
        sourceFile=source_info,
        importReport=report,
        pages=pages,
        assets=assets,
        fonts=get_bundled_fonts(),
        thumbnailAssetId=thumbnail_asset_id,
    )
    save_project_document(project)
    return project


def _convert_docx_via_word_or_libreoffice(docx_bytes: bytes, filename: str) -> tuple[Optional[bytes], Optional[str]]:
    """Attempt native DOCX->PDF rendering using Microsoft Word COM (Windows) or LibreOffice."""
    with tempfile.TemporaryDirectory() as tmpdir:
        in_path = Path(tmpdir) / (Path(filename).name or "document.docx")
        out_pdf = Path(tmpdir) / (in_path.stem + ".pdf")
        in_path.write_bytes(docx_bytes)

        # Tier 1: Microsoft Word COM on Windows
        if check_ms_word_windows():
            ps_script = (
                "$word = New-Object -ComObject Word.Application; "
                "$word.Visible = $false; "
                f"$doc = $word.Documents.Open('{str(in_path)}', $false, $true); "
                f"$doc.ExportAsFixedFormat('{str(out_pdf)}', 17); "
                "$doc.Close($false); $word.Quit();"
            )
            try:
                res = subprocess.run(
                    ["powershell", "-NoProfile", "-Command", ps_script],
                    capture_output=True,
                    text=True,
                    timeout=60,
                    check=False,
                )
                if res.returncode == 0 and out_pdf.exists() and out_pdf.stat().st_size > 0:
                    return out_pdf.read_bytes(), "Microsoft Word Native Renderer + PyMuPDF Reconstruction"
            except Exception:
                pass

        # Tier 2: LibreOffice headless
        soffice = find_libreoffice()
        if soffice:
            try:
                res = subprocess.run(
                    [soffice, "--headless", "--convert-to", "pdf", "--outdir", tmpdir, str(in_path)],
                    capture_output=True,
                    text=True,
                    timeout=90,
                    check=False,
                )
                if res.returncode == 0 and out_pdf.exists() and out_pdf.stat().st_size > 0:
                    return out_pdf.read_bytes(), "LibreOffice Writer Renderer + PyMuPDF Reconstruction"
            except Exception:
                pass

    return None, None


def import_docx_bytes(
    docx_bytes: bytes,
    filename: str,
    project_name: Optional[str] = None,
) -> ProjectDocument:
    """Import DOCX using MS Word -> LibreOffice -> Native python-docx structural layout fallback."""
    converted_pdf, engine_used = _convert_docx_via_word_or_libreoffice(docx_bytes, filename)
    if converted_pdf and engine_used:
        return import_pdf_bytes(
            pdf_bytes=converted_pdf,
            filename=Path(filename).stem + ".pdf",
            project_name=project_name or Path(filename).stem,
            source_override_bytes=docx_bytes,
            source_override_filename=filename,
            source_override_mime="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            engine_label=engine_used,
        )

    # Tier 3: Native python-docx structural parser & automatic multi-page layout engine
    import docx
    from docx.oxml.ns import qn

    project_id = f"proj-{uuid.uuid4().hex[:12]}"
    now = utc_now_iso()
    assets: dict[str, AssetRecord] = {}
    warnings: list[ImportWarning] = [
        ImportWarning(
            code="DOCX_NATIVE_LAYOUT_ENGINE",
            severity="info",
            messageFa="Microsoft Word و LibreOffice روی این سیستم نصب نیستند؛ سند DOCX با موتور تحلیل ساختاری داخلی python-docx به صفحات و عناصر کاملاً قابل ویرایش تبدیل شد. شکست خطوط ممکن است اندکی با Word متفاوت باشد.",
            messageEn="Neither Microsoft Word nor LibreOffice is installed locally; DOCX was parsed with PageStudio's native structural python-docx layout engine into fully editable objects. Exact line breaks may vary slightly from Word.",
        )
    ]

    src_asset, _ = save_asset_bytes(
        project_id,
        docx_bytes,
        filename,
        kind="source-document",
        mime_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )
    assets[src_asset.id] = src_asset
    source_info = SourceFileInfo(
        filename=filename,
        mimeType=src_asset.mimeType,
        sizeBytes=len(docx_bytes),
        sha256=compute_sha256(docx_bytes),
        assetId=src_asset.id,
    )

    document = docx.Document(io.BytesIO(docx_bytes))
    sec = document.sections[0]
    w_mm = round((sec.page_width.mm if sec.page_width else 210.0), 2)
    h_mm = round((sec.page_height.mm if sec.page_height else 297.0), 2)
    preset, orientation = detect_paper_preset(w_mm, h_mm)
    margins = PageMargins(
        top=round(sec.top_margin.mm if sec.top_margin else 20.0, 1),
        right=round(sec.right_margin.mm if sec.right_margin else 20.0, 1),
        bottom=round(sec.bottom_margin.mm if sec.bottom_margin else 20.0, 1),
        left=round(sec.left_margin.mm if sec.left_margin else 20.0, 1),
    )

    content_w = max(40.0, w_mm - margins.left - margins.right)
    max_y = h_mm - margins.bottom

    # Header & Footer from first section
    header_text = "\n".join(p.text.strip() for p in sec.header.paragraphs if p.text.strip()) if sec.header else ""
    footer_text = "\n".join(p.text.strip() for p in sec.footer.paragraphs if p.text.strip()) if sec.footer else ""

    pages: list[PageModel] = []
    detected_fonts: set[str] = set()
    missing_fonts: set[str] = set()
    total_text_blocks = 0
    total_images = 0
    total_shapes = 0
    total_tables = 0

    def new_page() -> PageModel:
        idx = len(pages)
        pg = PageModel(
            id=f"page-{uuid.uuid4().hex[:10]}",
            index=idx,
            name=f"صفحه {idx + 1}",
            preset=preset,  # type: ignore[arg-type]
            width=w_mm,
            height=h_mm,
            orientation=orientation,  # type: ignore[arg-type]
            margins=margins.model_copy(),
            elements=[],
        )
        if header_text:
            pg.header.enabled = True
            pg.header.text = header_text
        if footer_text:
            pg.footer.enabled = True
            pg.footer.text = footer_text
        pages.append(pg)
        return pg

    cur_page = new_page()
    cursor_y = margins.top
    z_counter = 10

    def estimate_text_height_mm(text: str, font_pt: float, width_mm: float, line_height: float) -> float:
        avg_char_mm = max(1.4, font_pt * PT_TO_MM * 0.56)
        chars_per_line = max(8, int(width_mm / avg_char_mm))
        lines_count = 0
        for raw_ln in text.split("\n"):
            lines_count += max(1, math.ceil(max(1, len(raw_ln)) / chars_per_line))
        return round(lines_count * (font_pt * PT_TO_MM * line_height) + 2.5, 2)

    body = document.element.body
    para_map = {p._p: p for p in document.paragraphs}
    table_map = {t._tbl: t for t in document.tables}

    for child in body.iterchildren():
        if child in para_map:
            p = para_map[child]
            # Check explicit page break inside runs
            has_page_break = bool(child.findall(".//" + qn("w:br") + "[@" + qn("w:type") + "='page']"))
            if has_page_break and cur_page.elements:
                cur_page = new_page()
                cursor_y = margins.top

            # Check for embedded inline images inside this paragraph
            blips = child.findall(".//{http://schemas.openxmlformats.org/drawingml/2006/main}blip")
            for blip in blips:
                r_id = blip.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}embed")
                if not r_id or r_id not in document.part.related_parts:
                    continue
                img_part = document.part.related_parts[r_id]
                img_bytes = img_part.blob
                try:
                    pil_im = Image.open(io.BytesIO(img_bytes))
                    nat_w, nat_h = pil_im.size
                    ext = (pil_im.format or "PNG").lower()
                    if ext == "jpeg":
                        ext = "jpg"
                except Exception:
                    continue

                # Read wp:extent cx, cy in EMUs (1 mm = 36000 EMU)
                extents = child.findall(".//{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}extent")
                if extents:
                    iw_mm = float(extents[0].get("cx", 0)) / 36000.0
                    ih_mm = float(extents[0].get("cy", 0)) / 36000.0
                else:
                    iw_mm = min(content_w, nat_w * 25.4 / 96.0)
                    ih_mm = iw_mm * (nat_h / max(1, nat_w))

                if iw_mm > content_w:
                    scale = content_w / iw_mm
                    iw_mm *= scale
                    ih_mm *= scale
                if cursor_y + ih_mm > max_y and cur_page.elements:
                    cur_page = new_page()
                    cursor_y = margins.top

                total_images += 1
                img_asset, _ = save_asset_bytes(
                    project_id,
                    img_bytes,
                    f"docx_img_{total_images}.{ext}",
                    kind="image",
                    mime_type=f"image/{'jpeg' if ext == 'jpg' else ext}",
                    width=nat_w,
                    height=nat_h,
                )
                assets[img_asset.id] = img_asset
                cur_page.elements.append(
                    ImageElement(
                        id=f"el-{uuid.uuid4().hex[:10]}",
                        pageId=cur_page.id,
                        name=f"تصویر {total_images}",
                        x=round(margins.left + (content_w - iw_mm) / 2.0, 2),
                        y=round(cursor_y, 2),
                        width=round(iw_mm, 2),
                        height=round(ih_mm, 2),
                        zIndex=z_counter,
                        assetId=img_asset.id,
                        originalAssetId=img_asset.id,
                        fit="contain",
                        naturalWidth=nat_w,
                        naturalHeight=nat_h,
                        sourceMeta=SourceElementMeta(origin="docx-image"),
                    )
                )
                z_counter += 1
                cursor_y += ih_mm + 4.0

            text = p.text.strip()
            if not text:
                cursor_y += 3.5
                continue

            # Extract paragraph & run styling
            style_name = (p.style.name if p.style else "") or ""
            is_heading = style_name.lower().startswith("heading") or style_name.lower() == "title"
            font_pt = 11.5
            if style_name.lower() == "title":
                font_pt = 20.0
            elif "heading 1" in style_name.lower():
                font_pt = 16.5
            elif "heading 2" in style_name.lower():
                font_pt = 14.0
            elif "heading 3" in style_name.lower():
                font_pt = 12.5

            is_bold = is_heading
            is_italic = False
            is_underline = False
            is_strike = False
            color_hex = "#111827"
            raw_font = ""

            for run in p.runs:
                if not run.text.strip():
                    continue
                if run.font.size:
                    font_pt = round(run.font.size.pt, 1)
                if run.bold is not None:
                    is_bold = bool(run.bold)
                if run.italic is not None:
                    is_italic = bool(run.italic)
                if run.underline:
                    is_underline = True
                if run.font.strike:
                    is_strike = True
                if run.font.color and run.font.color.rgb:
                    color_hex = f"#{str(run.font.color.rgb)}"
                if run.font.name:
                    raw_font = run.font.name
                    detected_fonts.add(raw_font)
                break

            # Detect RTL via w:bidi or text characters
            ppr = child.find(qn("w:pPr"))
            bidi_el = ppr.find(qn("w:bidi")) if ppr is not None else None
            direction = "rtl" if (bidi_el is not None and bidi_el.get(qn("w:val")) != "0") else detect_text_direction(text)

            mapped_font, is_missing = map_pdf_font_name(raw_font, direction == "rtl")
            if is_missing and raw_font:
                missing_fonts.add(raw_font)

            align_map = {
                0: "left",
                1: "center",
                2: "right",
                3: "justify",
            }
            p_align = align_map.get(int(p.alignment) if p.alignment is not None else -1, "right" if direction == "rtl" else "left")
            line_height = 1.55 if direction == "rtl" else 1.45
            space_before = round(p.paragraph_format.space_before.mm, 2) if p.paragraph_format.space_before else (3.0 if is_heading else 0.0)
            space_after = round(p.paragraph_format.space_after.mm, 2) if p.paragraph_format.space_after else 3.0

            box_h = estimate_text_height_mm(text, font_pt, content_w, line_height)
            cursor_y += space_before
            if cursor_y + box_h > max_y and cur_page.elements:
                cur_page = new_page()
                cursor_y = margins.top

            decoration = "none"
            if is_underline and is_strike:
                decoration = "underline line-through"
            elif is_underline:
                decoration = "underline"
            elif is_strike:
                decoration = "line-through"

            total_text_blocks += 1
            cur_page.elements.append(
                TextElement(
                    id=f"el-{uuid.uuid4().hex[:10]}",
                    pageId=cur_page.id,
                    name=f"عنوان {total_text_blocks}" if is_heading else f"پاراگراف {total_text_blocks}",
                    x=round(margins.left, 2),
                    y=round(cursor_y, 2),
                    width=round(content_w, 2),
                    height=round(min(max_y - margins.top, box_h), 2),
                    zIndex=z_counter,
                    content=text,
                    style=TextStyle(
                        fontFamily=mapped_font,
                        fontSize=font_pt,
                        fontWeight=700 if is_bold else 400,
                        fontStyle="italic" if is_italic else "normal",
                        textDecoration=decoration,  # type: ignore[arg-type]
                        color=color_hex,
                        lineHeight=line_height,
                        textAlign=p_align,  # type: ignore[arg-type]
                        direction=direction,  # type: ignore[arg-type]
                    ),
                    sourceMeta=SourceElementMeta(
                        origin="docx-text",
                        originalFont=raw_font or None,
                        missingFont=is_missing,
                    ),
                )
            )
            z_counter += 1
            cursor_y += box_h + space_after

        elif child in table_map:
            tbl = table_map[child]
            total_tables += 1
            rows = tbl.rows
            if not rows:
                continue
            num_cols = max(1, len(rows[0].cells))
            col_w = content_w / num_cols

            for r_idx, row in enumerate(rows):
                cell_texts = [c.text.strip() for c in row.cells[:num_cols]]
                row_h = max(
                    9.0,
                    max(
                        estimate_text_height_mm(ct or " ", 10.5, max(12.0, col_w - 3.0), 1.4) + 2.0
                        for ct in cell_texts
                    ),
                )
                if cursor_y + row_h > max_y and cur_page.elements:
                    cur_page = new_page()
                    cursor_y = margins.top

                for c_idx, ct in enumerate(cell_texts):
                    cx = round(margins.left + c_idx * col_w, 2)
                    cy = round(cursor_y, 2)
                    fill_col = "#f1f5f9" if r_idx == 0 else "#ffffff"
                    total_shapes += 1
                    cur_page.elements.append(
                        ShapeElement(
                            id=f"el-{uuid.uuid4().hex[:10]}",
                            pageId=cur_page.id,
                            name=f"سلول جدول {total_tables} ({r_idx + 1},{c_idx + 1})",
                            shapeKind="table-cell",
                            x=cx,
                            y=cy,
                            width=round(col_w, 2),
                            height=round(row_h, 2),
                            zIndex=z_counter,
                            fillColor=fill_col,
                            strokeColor="#cbd5e1",
                            strokeWidth=0.6,
                            sourceMeta=SourceElementMeta(
                                origin="docx-table",
                                tableMeta={"table": total_tables, "row": r_idx, "col": c_idx},
                            ),
                        )
                    )
                    z_counter += 1
                    if ct:
                        c_dir = detect_text_direction(ct)
                        total_text_blocks += 1
                        cur_page.elements.append(
                            TextElement(
                                id=f"el-{uuid.uuid4().hex[:10]}",
                                pageId=cur_page.id,
                                name=f"متن جدول {total_tables} ({r_idx + 1},{c_idx + 1})",
                                x=round(cx + 1.0, 2),
                                y=round(cy + 0.8, 2),
                                width=round(max(8.0, col_w - 2.0), 2),
                                height=round(max(5.0, row_h - 1.6), 2),
                                zIndex=z_counter,
                                content=ct,
                                style=TextStyle(
                                    fontFamily="Vazirmatn" if c_dir == "rtl" else "Inter",
                                    fontSize=10.5,
                                    fontWeight=700 if r_idx == 0 else 400,
                                    textAlign="right" if c_dir == "rtl" else "left",
                                    direction=c_dir,  # type: ignore[arg-type]
                                    verticalAlign="middle",
                                ),
                                sourceMeta=SourceElementMeta(origin="docx-table"),
                            )
                        )
                        z_counter += 1
                cursor_y += row_h
            cursor_y += 4.0

    if missing_fonts:
        warnings.append(
            ImportWarning(
                code="MISSING_FONTS",
                severity="warning",
                messageFa=f"برخی فونت‌های سند یافت نشدند ({', '.join(sorted(missing_fonts)[:6])}).",
                messageEn=f"Some DOCX fonts were not installed locally ({', '.join(sorted(missing_fonts)[:6])}).",
            )
        )

    sample_text = " ".join(
        el.content for pg in pages[:2] for el in pg.elements if isinstance(el, TextElement)
    )[:1000]
    default_lang = "fa" if detect_text_direction(sample_text, "rtl") == "rtl" else "en"

    report = ImportReport(
        sourceFilename=filename,
        sourceFormat="docx",
        engineUsed="Native python-docx Structural Pagination Engine",
        pageCount=len(pages),
        textBlockCount=total_text_blocks,
        imageCount=total_images,
        shapeCount=total_shapes,
        tableCount=total_tables,
        detectedFonts=sorted(detected_fonts),
        missingFonts=sorted(missing_fonts),
        qualityScore=86 if not missing_fonts else 80,
        qualityLabel="good",
        warnings=warnings,
    )

    project = ProjectDocument(
        id=project_id,
        name=project_name or Path(filename).stem,
        createdAt=now,
        updatedAt=now,
        defaultLanguage=default_lang,  # type: ignore[arg-type]
        sourceFile=source_info,
        importReport=report,
        pages=pages,
        assets=assets,
        fonts=get_bundled_fonts(),
    )
    save_project_document(project)
    return project


def import_images_bytes(
    files: list[tuple[bytes, str, str]],
    project_name: Optional[str] = None,
    page_preset: str = "A4",
    run_ocr: bool = False,
) -> ProjectDocument:
    """Import one or multiple images (JPG/PNG/WebP) as independent editable pages."""
    project_id = f"proj-{uuid.uuid4().hex[:12]}"
    now = utc_now_iso()
    assets: dict[str, AssetRecord] = {}
    pages: list[PageModel] = []
    warnings: list[ImportWarning] = []
    total_text_blocks = 0
    ocr_applied = False
    ocr_low_conf = 0
    thumbnail_asset_id: Optional[str] = None

    first_bytes, first_name, first_mime = files[0]
    src_asset, _ = save_asset_bytes(
        project_id, first_bytes, first_name, kind="source-document", mime_type=first_mime
    )
    assets[src_asset.id] = src_asset
    source_info = SourceFileInfo(
        filename=first_name if len(files) == 1 else f"{first_name} (+{len(files) - 1} files)",
        mimeType=first_mime,
        sizeBytes=sum(len(f[0]) for f in files),
        sha256=compute_sha256(first_bytes),
        assetId=src_asset.id,
    )

    base_pw, base_ph = PAPER_SIZES_MM.get(page_preset, PAPER_SIZES_MM["A4"])

    for idx, (img_bytes, fname, mime) in enumerate(files):
        pil_im = Image.open(io.BytesIO(img_bytes))
        nat_w, nat_h = pil_im.size
        is_landscape = nat_w > nat_h
        w_mm, h_mm = (base_ph, base_pw) if is_landscape else (base_pw, base_ph)
        orientation = "landscape" if is_landscape else "portrait"
        page_id = f"page-{uuid.uuid4().hex[:10]}"

        # Preserve original bytes untouched without recompression
        img_asset, _ = save_asset_bytes(
            project_id,
            img_bytes,
            fname,
            kind="image",
            mime_type=mime,
            width=nat_w,
            height=nat_h,
        )
        assets[img_asset.id] = img_asset
        if idx == 0:
            thumbnail_asset_id = img_asset.id

        margin = 10.0
        avail_w = w_mm - margin * 2
        avail_h = h_mm - margin * 2
        scale = min(avail_w / max(1, nat_w), avail_h / max(1, nat_h))
        disp_w = round(nat_w * scale, 2)
        disp_h = round(nat_h * scale, 2)
        pos_x = round((w_mm - disp_w) / 2.0, 2)
        pos_y = round((h_mm - disp_h) / 2.0, 2)

        elements: list[PageElement] = [
            ImageElement(
                id=f"el-{uuid.uuid4().hex[:10]}",
                pageId=page_id,
                name=Path(fname).stem or f"تصویر {idx + 1}",
                x=pos_x,
                y=pos_y,
                width=disp_w,
                height=disp_h,
                zIndex=10,
                assetId=img_asset.id,
                originalAssetId=img_asset.id,
                fit="contain",
                naturalWidth=nat_w,
                naturalHeight=nat_h,
                sourceMeta=SourceElementMeta(origin="image-import"),
            )
        ]

        # Print DPI check
        dpi_x = nat_w / (disp_w / 25.4) if disp_w > 0 else 0
        if dpi_x < 150:
            warnings.append(
                ImportWarning(
                    code="LOW_PRINT_DPI",
                    severity="warning",
                    pageIndex=idx,
                    messageFa=f"تصویر صفحه {idx + 1} دارای وضوح تقریبی {int(dpi_x)} DPI است (کمتر از ۱۵۰ DPI پیشنهادی چاپ).",
                    messageEn=f"Image on page {idx + 1} is approximately {int(dpi_x)} DPI (below recommended 150-300 DPI for print).",
                )
            )

        if run_ocr:
            ocr_els, low_c = _run_tesseract_ocr_on_image(pil_im, disp_w, disp_h, page_id, 20)
            for oe in ocr_els:
                oe.x = round(oe.x + pos_x, 2)
                oe.y = round(oe.y + pos_y, 2)
            elements.extend(ocr_els)
            total_text_blocks += len(ocr_els)
            if ocr_els:
                ocr_applied = True
                ocr_low_conf += low_c

        pages.append(
            PageModel(
                id=page_id,
                index=idx,
                name=f"صفحه {idx + 1}",
                preset=page_preset if page_preset in PAPER_SIZES_MM else "A4",  # type: ignore[arg-type]
                width=w_mm,
                height=h_mm,
                orientation=orientation,  # type: ignore[arg-type]
                margins=PageMargins(top=margin, right=margin, bottom=margin, left=margin),
                sourcePreviewAssetId=img_asset.id,
                elements=elements,
            )
        )

    report = ImportReport(
        sourceFilename=source_info.filename,
        sourceFormat="image",
        engineUsed="Lossless Multi-Image Page Composer (Pillow)",
        pageCount=len(pages),
        textBlockCount=total_text_blocks,
        imageCount=len(files),
        shapeCount=0,
        ocrApplied=ocr_applied,
        ocrLowConfidenceCount=ocr_low_conf,
        qualityScore=95,
        qualityLabel="excellent",
        warnings=warnings,
    )

    project = ProjectDocument(
        id=project_id,
        name=project_name or Path(first_name).stem,
        createdAt=now,
        updatedAt=now,
        defaultLanguage="fa",
        sourceFile=source_info,
        importReport=report,
        pages=pages,
        assets=assets,
        fonts=get_bundled_fonts(),
        thumbnailAssetId=thumbnail_asset_id,
    )
    save_project_document(project)
    return project


def import_txt_bytes(
    txt_bytes: bytes,
    filename: str,
    project_name: Optional[str] = None,
) -> ProjectDocument:
    """Import plain text file into cleanly paginated editable Persian/English pages."""
    project_id = f"proj-{uuid.uuid4().hex[:12]}"
    now = utc_now_iso()
    assets: dict[str, AssetRecord] = {}

    src_asset, _ = save_asset_bytes(
        project_id, txt_bytes, filename, kind="source-document", mime_type="text/plain"
    )
    assets[src_asset.id] = src_asset
    source_info = SourceFileInfo(
        filename=filename,
        mimeType="text/plain",
        sizeBytes=len(txt_bytes),
        sha256=compute_sha256(txt_bytes),
        assetId=src_asset.id,
    )

    text: Optional[str] = None
    for enc in ("utf-8-sig", "utf-8", "utf-16", "cp1256", "latin-1"):
        try:
            text = txt_bytes.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    text = (text or "").replace("\r\n", "\n").replace("\r", "\n")

    direction = detect_text_direction(text, "rtl")
    w_mm, h_mm = PAPER_SIZES_MM["A4"]
    margins = PageMargins(top=20.0, right=20.0, bottom=20.0, left=20.0)
    content_w = w_mm - margins.left - margins.right
    max_y = h_mm - margins.bottom
    font_pt = 11.5
    line_height = 1.65

    paragraphs = [p.strip() for p in re.split(r"\n\s*\n", text) if p.strip()]
    if not paragraphs:
        paragraphs = [""]

    pages: list[PageModel] = []

    def add_page() -> PageModel:
        idx = len(pages)
        pg = PageModel(
            id=f"page-{uuid.uuid4().hex[:10]}",
            index=idx,
            name=f"صفحه {idx + 1}",
            preset="A4",
            width=w_mm,
            height=h_mm,
            orientation="portrait",
            margins=margins.model_copy(),
            elements=[],
        )
        pages.append(pg)
        return pg

    cur_page = add_page()
    cursor_y = margins.top
    avg_char_mm = font_pt * PT_TO_MM * 0.54
    chars_per_line = max(20, int(content_w / avg_char_mm))
    total_blocks = 0

    for idx, para in enumerate(paragraphs, start=1):
        p_dir = detect_text_direction(para, direction)
        lines_est = sum(max(1, math.ceil(max(1, len(ln)) / chars_per_line)) for ln in para.split("\n"))
        box_h = round(lines_est * (font_pt * PT_TO_MM * line_height) + 3.0, 2)

        if cursor_y + box_h > max_y and cur_page.elements:
            cur_page = add_page()
            cursor_y = margins.top

        total_blocks += 1
        cur_page.elements.append(
            TextElement(
                id=f"el-{uuid.uuid4().hex[:10]}",
                pageId=cur_page.id,
                name=f"پاراگراف {idx}",
                x=margins.left,
                y=round(cursor_y, 2),
                width=content_w,
                height=round(min(max_y - margins.top, box_h), 2),
                zIndex=10 + idx,
                content=para,
                style=TextStyle(
                    fontFamily="Vazirmatn" if p_dir == "rtl" else "Inter",
                    fontSize=font_pt,
                    lineHeight=line_height,
                    textAlign="right" if p_dir == "rtl" else "left",
                    direction=p_dir,  # type: ignore[arg-type]
                ),
                sourceMeta=SourceElementMeta(origin="txt-import"),
            )
        )
        cursor_y += box_h + 3.5

    report = ImportReport(
        sourceFilename=filename,
        sourceFormat="txt",
        engineUsed="PageStudio Deterministic Text Paginator",
        pageCount=len(pages),
        textBlockCount=total_blocks,
        imageCount=0,
        shapeCount=0,
        qualityScore=98,
        qualityLabel="excellent",
        warnings=[],
    )

    project = ProjectDocument(
        id=project_id,
        name=project_name or Path(filename).stem,
        createdAt=now,
        updatedAt=now,
        defaultLanguage="fa" if direction == "rtl" else "en",
        sourceFile=source_info,
        importReport=report,
        pages=pages,
        assets=assets,
        fonts=get_bundled_fonts(),
    )
    save_project_document(project)
    return project
