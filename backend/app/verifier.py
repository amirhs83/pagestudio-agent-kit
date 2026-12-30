from __future__ import annotations

import io
import math
from pathlib import Path
from typing import Any

import numpy as np
import pymupdf as fitz
from PIL import Image, ImageChops

from .config import EXPORTS_DIR, PT_TO_MM


def compare_pdfs_visually(
    source_pdf_bytes: bytes,
    exported_pdf_bytes: bytes,
    save_dir: Path | None = None,
    dpi: int = 120,
) -> dict[str, Any]:
    """Compare original source PDF against exported PDF page by page (geometry, text, and pixel similarity)."""
    src_doc = fitz.open(stream=source_pdf_bytes, filetype="pdf")
    exp_doc = fitz.open(stream=exported_pdf_bytes, filetype="pdf")
    out_dir = save_dir or (EXPORTS_DIR / "visual_checks")
    out_dir.mkdir(parents=True, exist_ok=True)

    try:
        src_count = len(src_doc)
        exp_count = len(exp_doc)
        compared_pages = min(src_count, exp_count)
        pages_result: list[dict[str, Any]] = []

        for idx in range(compared_pages):
            sp = src_doc[idx]
            ep = exp_doc[idx]

            sw_mm = round(float(sp.rect.width) * PT_TO_MM, 2)
            sh_mm = round(float(sp.rect.height) * PT_TO_MM, 2)
            ew_mm = round(float(ep.rect.width) * PT_TO_MM, 2)
            eh_mm = round(float(ep.rect.height) * PT_TO_MM, 2)
            dims_match = abs(sw_mm - ew_mm) <= 1.5 and abs(sh_mm - eh_mm) <= 1.5

            s_pix = sp.get_pixmap(dpi=dpi, alpha=False)
            e_pix = ep.get_pixmap(dpi=dpi, alpha=False)
            s_img = Image.frombytes("RGB", (s_pix.width, s_pix.height), s_pix.samples)
            e_img = Image.frombytes("RGB", (e_pix.width, e_pix.height), e_pix.samples)

            if e_img.size != s_img.size:
                e_img = e_img.resize(s_img.size, Image.Resampling.LANCZOS)

            s_arr = np.asarray(s_img, dtype=np.float32)
            e_arr = np.asarray(e_img, dtype=np.float32)
            mse = float(np.mean((s_arr - e_arr) ** 2))
            rmse = math.sqrt(mse)
            # Pixel similarity score (0..100)
            similarity = round(max(0.0, min(100.0, (1.0 - rmse / 255.0) * 100.0)), 2)

            # Save side-by-side + amplified diff PNG for visual QA
            diff_img = ImageChops.difference(s_img, e_img).point(lambda p: min(255, p * 4))
            combined = Image.new("RGB", (s_img.width * 3 + 16, s_img.height), (240, 242, 245))
            combined.paste(s_img, (0, 0))
            combined.paste(e_img, (s_img.width + 8, 0))
            combined.paste(diff_img, (s_img.width * 2 + 16, 0))
            cmp_path = out_dir / f"compare_page_{idx + 1}.png"
            combined.save(cmp_path, format="PNG")

            s_text = sp.get_text("text").strip()
            e_text = ep.get_text("text").strip()
            s_words = set(s_text.split())
            e_words = set(e_text.split())
            text_overlap = (
                round(len(s_words & e_words) / max(1, len(s_words)) * 100.0, 1)
                if s_words
                else 100.0
            )

            pages_result.append(
                {
                    "pageIndex": idx,
                    "sourceSizeMm": [sw_mm, sh_mm],
                    "exportedSizeMm": [ew_mm, eh_mm],
                    "dimensionsMatch": dims_match,
                    "pixelSimilarity": similarity,
                    "rmse": round(rmse, 2),
                    "sourceTextChars": len(s_text),
                    "exportedTextChars": len(e_text),
                    "textWordOverlapPct": text_overlap,
                    "comparisonImagePath": str(cmp_path),
                }
            )

        avg_sim = (
            round(sum(p["pixelSimilarity"] for p in pages_result) / len(pages_result), 2)
            if pages_result
            else 0.0
        )
        return {
            "sourcePageCount": src_count,
            "exportedPageCount": exp_count,
            "pageCountMatch": src_count == exp_count,
            "averagePixelSimilarity": avg_sim,
            "allDimensionsMatch": all(p["dimensionsMatch"] for p in pages_result),
            "pages": pages_result,
        }
    finally:
        src_doc.close()
        exp_doc.close()
