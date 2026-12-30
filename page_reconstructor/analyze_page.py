"""Zero-token local PDF page analyzer for PageStudio AI Reconstruction Kit.

Usage:
    backend\\.venv\\Scripts\\python.exe page_reconstructor\\analyze_page.py --pdf "<path.pdf>" --page 6 --out "<work_dir>"

What it does (0 LLM tokens):
1. Detects whether the target PDF page is native vector (editable directly in PageStudio
   with 0 AI tokens) or scanned/rasterized.
2. Renders a clean 300-DPI source image + zoomed high-readability tiles so even small/cheap
   vision models can transcribe 7pt text with zero typos.
3. Uses OpenCV + NumPy to measure exact page print dimensions (preserving exact aspect ratio),
   detect colored panels/boxes/ribbons with exact median HEX colors and mm coordinates,
   detect column layout bounds, and list installed local fonts.
4. Writes a compact `layout_analysis.json` that the AI reads instead of guessing coordinates.
"""
from __future__ import annotations

import argparse
import json
import os
import platform
import sys
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import pymupdf as fitz
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


def rgb_to_hex(rgb: tuple[int, int, int] | np.ndarray) -> str:
    return f"#{int(rgb[0]):02x}{int(rgb[1]):02x}{int(rgb[2]):02x}"


def detect_colored_regions(
    img_rgb: np.ndarray,
    target_w_mm: float,
    target_h_mm: float,
) -> list[dict[str, Any]]:
    """Detect prominent solid colored boxes, tabs, ribbons, and shaded panels via OpenCV."""
    h, w, _ = img_rgb.shape
    hsv = cv2.cvtColor(img_rgb, cv2.COLOR_RGB2HSV)
    # Non-white pixels (either noticeable saturation OR noticeably darker than paper)
    gray = cv2.cvtColor(img_rgb, cv2.COLOR_RGB2GRAY)
    colored_mask = ((hsv[:, :, 1] > 45) & (hsv[:, :, 2] > 40)) | ((gray < 232) & (gray > 75))
    mask_u8 = (colored_mask.astype(np.uint8)) * 255

    # Close small gaps caused by white text inside solid colored boxes
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (max(9, w // 90), max(9, h // 120)))
    closed = cv2.morphologyEx(mask_u8, cv2.MORPH_CLOSE, kernel)

    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(closed, connectivity=8)
    regions: list[dict[str, Any]] = []
    min_area = (w * h) * 0.002  # at least 0.2% of page

    for i in range(1, num_labels):
        x, y, bw, bh, area = stats[i]
        if area < min_area or bw < 25 or bh < 18:
            continue
        # Ensure reasonably solid fill (exclude sparse body text paragraphs)
        fill_ratio = area / max(1, bw * bh)
        if fill_ratio < 0.48:
            continue
        patch = img_rgb[y : y + bh, x : x + bw]
        # Compute dominant non-white color inside the box
        non_white = patch[(patch[:, :, 0] < 240) | (patch[:, :, 1] < 240) | (patch[:, :, 2] < 240)]
        if len(non_white) < 50:
            continue
        med_rgb = np.median(non_white, axis=0)
        # Skip pure dark-text-only blocks that got merged
        if np.mean(med_rgb) < 55 and fill_ratio < 0.72:
            continue

        regions.append(
            {
                "xMm": round(x / w * target_w_mm, 1),
                "yMm": round(y / h * target_h_mm, 1),
                "wMm": round(bw / w * target_w_mm, 1),
                "hMm": round(bh / h * target_h_mm, 1),
                "xRatio": round(x / w, 4),
                "yRatio": round(y / h, 4),
                "wRatio": round(bw / w, 4),
                "hRatio": round(bh / h, 4),
                "dominantHex": rgb_to_hex(med_rgb),
                "fillRatio": round(float(fill_ratio), 2),
            }
        )

    regions.sort(key=lambda r: (r["yMm"], r["xMm"]))
    return regions[:24]


def detect_content_bounds_and_columns(
    img_rgb: np.ndarray,
    target_w_mm: float,
    target_h_mm: float,
) -> dict[str, Any]:
    """Measure exact outer margins and detect 2-column / 3-column vertical gutters."""
    h, w, _ = img_rgb.shape
    nonwhite = (img_rgb[:, :, 0] < 244) | (img_rgb[:, :, 1] < 244) | (img_rgb[:, :, 2] < 244)
    ys, xs = np.where(nonwhite)
    if not len(xs):
        return {"marginsMm": {"top": 15, "right": 15, "bottom": 15, "left": 15}, "columns": []}

    left_mm = round(float(xs.min()) / w * target_w_mm, 1)
    right_mm = round((1.0 - float(xs.max()) / w) * target_w_mm, 1)
    top_mm = round(float(ys.min()) / h * target_h_mm, 1)
    bottom_mm = round((1.0 - float(ys.max()) / h) * target_h_mm, 1)

    # Check middle 55% vertically for a vertical white gutter (2-column magazine layout)
    mid_band = nonwhite[int(0.38 * h) : int(0.92 * h), :]
    col_density = mid_band.mean(axis=0)
    center_start = int(0.42 * w)
    center_end = int(0.58 * w)
    low_cols = np.where(col_density[center_start:center_end] < 0.015)[0]
    columns: list[dict[str, float]] = []
    if len(low_cols) >= max(8, int(w * 0.015)):
        g_start = (center_start + int(low_cols.min())) / w * target_w_mm
        g_end = (center_start + int(low_cols.max())) / w * target_w_mm
        columns = [
            {"name": "left_column", "xMm": left_mm, "widthMm": round(g_start - left_mm, 1)},
            {"name": "right_column", "xMm": round(g_end, 1), "widthMm": round((target_w_mm - right_mm) - g_end, 1)},
        ]

    return {
        "marginsMm": {"top": top_mm, "right": right_mm, "bottom": bottom_mm, "left": left_mm},
        "columns": columns,
    }


def list_key_local_fonts() -> list[str]:
    # Always prioritize PageStudio's bundled offline SIL-OFL print editorial & Persian fonts
    bundled = [
        "Source Sans 3",
        "Jost",
        "Source Serif 4",
        "Vazirmatn",
        "Inter",
    ]
    if platform.system() != "Windows":
        return bundled + ["Georgia", "Arial", "Times New Roman"]
    win_fonts = {p.stem.lower() for p in (Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts").glob("*.tt*")}
    check_map = {
        "Georgia": "georgia",
        "Arial": "arial",
        "Tahoma": "tahoma",
        "Times New Roman": "times",
        "Calibri": "calibri",
        "Segoe UI": "segoeui",
        "Cambria": "cambria",
        "Bahnschrift": "bahnschrift",
        "Candara": "candara",
        "Corbel": "corbel",
        "Trebuchet MS": "trebuc",
    }
    found = list(bundled)
    for fam, stem in check_map.items():
        if any(s.startswith(stem) for s in win_fonts):
            found.append(fam)
    return found


def analyze_pdf_page(
    pdf_path: Path,
    page_number_1based: int,
    out_dir: Path,
    target_width_mm: float = 210.0,
) -> dict[str, Any]:
    out_dir.mkdir(parents=True, exist_ok=True)
    crops_dir = out_dir / "crops"
    crops_dir.mkdir(parents=True, exist_ok=True)

    doc = fitz.open(pdf_path)
    try:
        total_pages = len(doc)
        if page_number_1based < 1 or page_number_1based > total_pages:
            raise ValueError(f"Page {page_number_1based} out of range (1..{total_pages})")
        page = doc[page_number_1based - 1]
        w_pt, h_pt = float(page.rect.width), float(page.rect.height)
        pt_to_mm = 25.4 / 72.0
        orig_w_mm = round(w_pt * pt_to_mm, 2)
        orig_h_mm = round(h_pt * pt_to_mm, 2)
        aspect = w_pt / max(1.0, h_pt)

        # Print-friendly magazine scale preserving EXACT original aspect ratio
        if orig_w_mm < 170.0:
            t_w = round(target_width_mm, 2)
            t_h = round(target_width_mm / aspect, 2)
        else:
            t_w, t_h = orig_w_mm, orig_h_mm

        raw_text = page.get_text("text").strip()
        fonts = page.get_fonts() or []
        drawings = page.get_drawings() or []
        images = page.get_image_info(xrefs=True) or []
        is_scanned = len(raw_text) < 25 and len(fonts) == 0

        # Save untouched single-page PDF slice for reference & visual diffing
        single_doc = fitz.open()
        single_doc.insert_pdf(doc, from_page=page_number_1based - 1, to_page=page_number_1based - 1)
        single_pdf_path = out_dir / "source_page.pdf"
        single_doc.save(single_pdf_path, garbage=3, deflate=True)
        single_doc.close()

        # Render 300 DPI reference PNG
        pix = page.get_pixmap(dpi=300, alpha=False)
        full_img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
        full_png_path = out_dir / "source_300dpi.png"
        full_img.save(full_png_path, format="PNG")

        # Save 5 readable zoom tiles so even weak/small vision models read tiny text accurately
        fw, fh = full_img.size
        tile_boxes = {
            "01_top_full.png": (0.0, 0.0, 1.0, 0.38),
            "02_mid_left.png": (0.0, 0.36, 0.52, 0.72),
            "03_bottom_left.png": (0.0, 0.68, 0.52, 1.0),
            "04_mid_right.png": (0.48, 0.36, 1.0, 0.72),
            "05_bottom_right.png": (0.48, 0.68, 1.0, 1.0),
        }
        crop_paths: dict[str, str] = {}
        for cname, (x0, y0, x1, y1) in tile_boxes.items():
            cpath = crops_dir / cname
            full_img.crop((int(x0 * fw), int(y0 * fh), int(x1 * fw), int(y1 * fh))).save(cpath)
            crop_paths[cname] = str(cpath)

        img_rgb = np.asarray(full_img)
        colored_regions = detect_colored_regions(img_rgb, t_w, t_h)
        bounds = detect_content_bounds_and_columns(img_rgb, t_w, t_h)

        analysis = {
            "sourcePdf": str(pdf_path.resolve()),
            "pageNumber": page_number_1based,
            "totalPages": total_pages,
            "isScannedOrRasterized": is_scanned,
            "recommendedWorkflow": (
                "ai-spec-reconstruction"
                if is_scanned
                else "direct-pagestudio-local-import (0 LLM tokens!)"
            ),
            "originalSizeMm": [orig_w_mm, orig_h_mm],
            "targetPrintSizeMm": [t_w, t_h],
            "aspectRatio": round(aspect, 6),
            "nativeStats": {
                "textChars": len(raw_text),
                "embeddedFonts": len(fonts),
                "vectorDrawings": len(drawings),
                "embeddedImages": len(images),
            },
            "marginsMm": bounds["marginsMm"],
            "detectedColumns": bounds["columns"],
            "detectedColoredPanels": colored_regions,
            "availableLocalFonts": list_key_local_fonts(),
            "artifacts": {
                "sourceSinglePagePdf": str(single_pdf_path),
                "source300DpiPng": str(full_png_path),
                "crops": crop_paths,
            },
        }

        out_json = out_dir / "layout_analysis.json"
        out_json.write_text(json.dumps(analysis, indent=2, ensure_ascii=False), encoding="utf-8")
        return analysis
    finally:
        doc.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Analyze a PDF page locally (0 AI tokens).")
    parser.add_argument("--pdf", required=True, help="Absolute path to source PDF")
    parser.add_argument("--page", type=int, required=True, help="1-based page number")
    parser.add_argument("--out", required=True, help="Output working directory")
    parser.add_argument("--width-mm", type=float, default=210.0, help="Target print width in mm")
    args = parser.parse_args()

    res = analyze_pdf_page(Path(args.pdf), args.page, Path(args.out), args.width_mm)
    print(json.dumps({
        "isScannedOrRasterized": res["isScannedOrRasterized"],
        "recommendedWorkflow": res["recommendedWorkflow"],
        "targetPrintSizeMm": res["targetPrintSizeMm"],
        "detectedColumns": res["detectedColumns"],
        "coloredPanelsCount": len(res["detectedColoredPanels"]),
        "analysisJson": str(Path(args.out) / "layout_analysis.json"),
    }, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
