"""Deterministic sample regression document generator for PageStudio QA.

Generates realistic test documents covering:
- Persian RTL text with ZWNJ, numbers, and mixed Persian/English
- English LTR text and hyperlinks
- Embedded PNG images (including alpha transparency)
- Structured tables
- Multi-page & mixed portrait/landscape documents
- DOCX with Persian + English + image + table
- Simulated scanned PDF (image-only page)
- Plain UTF-8 Persian/English TXT
"""
from __future__ import annotations

import base64
import io
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import docx
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor
from PIL import Image, ImageDraw
import pymupdf as fitz

from backend.app.models import (
    ExportPdfOptions,
    ImageElement,
    LineElement,
    PageModel,
    ProjectDocument,
    ShapeElement,
    TextElement,
    TextStyle,
)
from backend.app.pdf_exporter import export_project_to_pdf

SAMPLES_DIR = ROOT / "samples"
SAMPLES_DIR.mkdir(parents=True, exist_ok=True)


def make_chart_png(path: Path, accent: tuple[int, int, int] = (37, 99, 235)) -> bytes:
    """Create a crisp high-DPI sample bar-chart PNG with transparent rounded frame."""
    img = Image.new("RGBA", (720, 400), (255, 255, 255, 0))
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle((8, 8, 712, 392), radius=20, fill=(248, 250, 252, 255), outline=(203, 213, 225, 255), width=3)
    # Grid lines
    for y in (90, 160, 230, 300):
        draw.line((60, y, 660, y), fill=(226, 232, 240, 255), width=2)
    # Bars
    bars = [140, 220, 185, 265, 240, 305]
    bar_w = 56
    for i, bh in enumerate(bars):
        x0 = 95 + i * 92
        y1 = 335
        y0 = y1 - bh
        color = accent if i % 2 == 0 else (16, 185, 129)
        draw.rounded_rectangle((x0, y0, x0 + bar_w, y1), radius=8, fill=(*color, 255))
    draw.line((55, 335, 670, 335), fill=(71, 85, 105, 255), width=3)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    data = buf.getvalue()
    path.write_bytes(data)
    return data


def make_badge_png(path: Path) -> bytes:
    """Create a second transparent PNG image for replacement / multi-image testing."""
    img = Image.new("RGBA", (600, 360), (255, 255, 255, 0))
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle((12, 12, 588, 348), radius=24, fill=(15, 23, 42, 255), outline=(59, 130, 246, 255), width=4)
    draw.ellipse((60, 90, 220, 250), fill=(59, 130, 246, 255))
    draw.ellipse((110, 140, 270, 300), fill=(16, 185, 129, 210))
    draw.rounded_rectangle((310, 110, 530, 145), radius=8, fill=(248, 250, 252, 255))
    draw.rounded_rectangle((310, 170, 490, 198), radius=6, fill=(148, 163, 184, 255))
    draw.rounded_rectangle((310, 220, 450, 246), radius=6, fill=(100, 116, 139, 255))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    data = buf.getvalue()
    path.write_bytes(data)
    return data


def generate_persian_report_pdf(chart_png: bytes) -> Path:
    chart_uri = "data:image/png;base64," + base64.b64encode(chart_png).decode("ascii")
    p1_id = "sample-p1"
    p2_id = "sample-p2"

    # Page 1: Persian RTL title, divider, ZWNJ paragraphs, mixed Persian/English, chart image, link
    p1_els = [
        ShapeElement(
            id="s1", pageId=p1_id, name="کادر عنوان", shapeKind="rounded-rect",
            x=18, y=16, width=174, height=28, zIndex=5,
            fillColor="#f1f5f9", strokeColor="#cbd5e1", strokeWidth=0.75, borderRadius=3,
        ),
        TextElement(
            id="t1", pageId=p1_id, name="عنوان اصلی",
            x=24, y=20, width=162, height=13, zIndex=20,
            content="گزارش فنی صفحه‌آرایی و تولید اسناد PageStudio",
            style=TextStyle(fontFamily="Vazirmatn", fontSize=18, fontWeight=700, color="#0f172a", direction="rtl", textAlign="right"),
        ),
        TextElement(
            id="t2", pageId=p1_id, name="زیرعنوان",
            x=24, y=34, width=162, height=8, zIndex=21,
            content="نسخه 1.0 — پردازش کاملاً محلی بدون نیاز به کلید API خارجی",
            style=TextStyle(fontFamily="Vazirmatn", fontSize=10.5, fontWeight=500, color="#475569", direction="rtl", textAlign="right"),
        ),
        LineElement(
            id="l1", pageId=p1_id, name="خط جداکننده",
            x=18, y=50, width=174, height=1, zIndex=15,
            strokeColor="#2563eb", strokeWidth=1.5,
        ),
        TextElement(
            id="t3", pageId=p1_id, name="پاراگراف مقدمه",
            x=18, y=57, width=174, height=34, zIndex=22,
            content=(
                "در سیستم PageStudio، هر سند پس از وارد شدن به‌صورت ساختاری تحلیل می‌شود و به عناصر "
                "مستقل و قابل ویرایش تبدیل می‌گردد. این متن شامل نیم‌فاصله‌های استاندارد فارسی "
                "(می‌شود، صفحه‌آرایی، برنامه‌نویسی) و عبارات انگلیسی مانند PDF/A-2b و Chromium Print Engine است."
            ),
            style=TextStyle(fontFamily="Vazirmatn", fontSize=11.5, fontWeight=400, color="#1e293b", lineHeight=1.7, direction="rtl", textAlign="justify"),
        ),
        ImageElement(
            id="img1", pageId=p1_id, name="نمودار عملکرد",
            x=28, y=98, width=154, height=85, zIndex=25,
            assetId="chart-1", originalAssetId="chart-1", fit="contain",
            naturalWidth=720, naturalHeight=400,
        ),
        TextElement(
            id="t4", pageId=p1_id, name="لینک مرجع",
            x=18, y=192, width=174, height=12, zIndex=26,
            content="مستندات استاندارد: https://example.org/pagestudio",
            hyperlink="https://example.org/pagestudio",
            style=TextStyle(fontFamily="Vazirmatn", fontSize=10.5, fontWeight=500, color="#2563eb", direction="rtl", textAlign="right"),
        ),
    ]

    # Page 2: Structured 3x3 Persian table + English summary paragraph
    p2_els = [
        TextElement(
            id="t5", pageId=p2_id, name="عنوان صفحه دوم",
            x=18, y=20, width=174, height=12, zIndex=20,
            content="جدول مقایسه ویژگی‌های پردازش محلی",
            style=TextStyle(fontFamily="Vazirmatn", fontSize=15, fontWeight=700, color="#0f172a", direction="rtl", textAlign="right"),
        ),
    ]
    headers = ["وضعیت", "موتور محلی", "قابلیت"]
    rows = [
        ["فعال", "PyMuPDF", "استخراج متن و تصاویر PDF"],
        ["فعال", "Chromium", "خروجی PDF با متن قابل انتخاب"],
        ["فعال", "python-docx", "تحلیل ساختاری اسناد DOCX"],
    ]
    all_rows = [headers] + rows
    col_w = 58.0
    row_h = 14.0
    z = 30
    for r_i, row in enumerate(all_rows):
        for c_i, cell_txt in enumerate(row):
            cx = 18.0 + c_i * col_w
            cy = 38.0 + r_i * row_h
            p2_els.append(
                ShapeElement(
                    id=f"tbl-c-{r_i}-{c_i}", pageId=p2_id, name=f"سلول {r_i}-{c_i}", shapeKind="table-cell",
                    x=cx, y=cy, width=col_w, height=row_h, zIndex=z,
                    fillColor="#e2e8f0" if r_i == 0 else "#ffffff",
                    strokeColor="#94a3b8", strokeWidth=0.75,
                )
            )
            z += 1
            p2_els.append(
                TextElement(
                    id=f"tbl-t-{r_i}-{c_i}", pageId=p2_id, name=f"متن جدول {r_i}-{c_i}",
                    x=cx + 2, y=cy + 2, width=col_w - 4, height=row_h - 4, zIndex=z,
                    content=cell_txt,
                    style=TextStyle(
                        fontFamily="Vazirmatn", fontSize=10.5, fontWeight=700 if r_i == 0 else 400,
                        direction="rtl", textAlign="center", verticalAlign="middle",
                    ),
                )
            )
            z += 1

    p2_els.append(
        TextElement(
            id="t6", pageId=p2_id, name="English Summary",
            x=18, y=108, width=174, height=34, zIndex=z + 5,
            content=(
                "English Technical Note: PageStudio preserves editable text coordinates, "
                "embedded raster images, vector rectangles, and RTL/LTR typography without "
                "relying on external cloud AI APIs."
            ),
            style=TextStyle(fontFamily="Inter", fontSize=11, fontWeight=400, color="#334155", lineHeight=1.6, direction="ltr", textAlign="left"),
        )
    )

    proj = ProjectDocument(
        id="sample-gen-persian",
        name="گزارش نمونه PageStudio",
        createdAt="2026-01-01T00:00:00Z",
        updatedAt="2026-01-01T00:00:00Z",
        defaultLanguage="fa",
        pages=[
            PageModel(id=p1_id, index=0, name="صفحه ۱", width=210, height=297, elements=p1_els),
            PageModel(id=p2_id, index=1, name="صفحه ۲", width=210, height=297, elements=p2_els),
        ],
    )
    pdf_bytes, _ = export_project_to_pdf(proj, ExportPdfOptions(), inline_assets={"chart-1": chart_uri})
    out = SAMPLES_DIR / "sample_persian_report.pdf"
    out.write_bytes(pdf_bytes)
    return out


def generate_mixed_orientation_pdf(badge_png: bytes) -> Path:
    badge_uri = "data:image/png;base64," + base64.b64encode(badge_png).decode("ascii")
    p1 = PageModel(
        id="mix-p1", index=0, name="Page 1", preset="A4", width=210, height=297, orientation="portrait",
        elements=[
            TextElement(
                id="mt1", pageId="mix-p1", name="Title",
                x=20, y=22, width=170, height=16, zIndex=10,
                content="PageStudio Mixed Orientation & Bilingual Specification",
                style=TextStyle(fontFamily="Inter", fontSize=18, fontWeight=700, direction="ltr", textAlign="left"),
            ),
            TextElement(
                id="mt2", pageId="mix-p1", name="Persian Block",
                x=20, y=45, width=170, height=24, zIndex=11,
                content="این صفحه به صورت عمودی (A4 Portrait) تنظیم شده و صفحه دوم به صورت افقی (A4 Landscape) است.",
                style=TextStyle(fontFamily="Vazirmatn", fontSize=12, direction="rtl", textAlign="right"),
            ),
            ImageElement(
                id="mimg1", pageId="mix-p1", name="Badge",
                x=35, y=80, width=140, height=84, zIndex=12,
                assetId="badge-1", originalAssetId="badge-1", fit="contain",
                naturalWidth=600, naturalHeight=360,
            ),
        ],
    )
    p2 = PageModel(
        id="mix-p2", index=1, name="Page 2", preset="A4", width=297, height=210, orientation="landscape",
        elements=[
            TextElement(
                id="mt3", pageId="mix-p2", name="Landscape Heading",
                x=24, y=24, width=249, height=16, zIndex=10,
                content="Landscape Sheet — 297mm × 210mm",
                style=TextStyle(fontFamily="Inter", fontSize=20, fontWeight=700, direction="ltr", textAlign="center"),
            ),
            TextElement(
                id="mt4", pageId="mix-p2", name="Body",
                x=24, y=50, width=249, height=30, zIndex=11,
                content="Mixed page sizes and orientations are preserved identically during both PDF import and Chromium PDF export.",
                style=TextStyle(fontFamily="Inter", fontSize=12, direction="ltr", textAlign="left"),
            ),
        ],
    )
    proj = ProjectDocument(
        id="sample-gen-mixed", name="Mixed Orientation Sample",
        createdAt="2026-01-01T00:00:00Z", updatedAt="2026-01-01T00:00:00Z",
        defaultLanguage="en", pages=[p1, p2],
    )
    pdf_bytes, _ = export_project_to_pdf(proj, ExportPdfOptions(), inline_assets={"badge-1": badge_uri})
    out = SAMPLES_DIR / "sample_english_mixed.pdf"
    out.write_bytes(pdf_bytes)
    return out


def generate_scanned_pdf(source_pdf: Path) -> Path:
    """Rasterize page 1 of source_pdf into a pure image-only PDF simulating a scanned page."""
    src = fitz.open(source_pdf)
    pix = src[0].get_pixmap(dpi=150, alpha=False)
    img_bytes = pix.tobytes("png")
    w_pt, h_pt = src[0].rect.width, src[0].rect.height
    src.close()

    scanned = fitz.open()
    pg = scanned.new_page(width=w_pt, height=h_pt)
    pg.insert_image(pg.rect, stream=img_bytes)
    out = SAMPLES_DIR / "sample_scanned_page.pdf"
    scanned.save(out)
    scanned.close()
    return out


def generate_sample_docx(chart_path: Path) -> Path:
    doc = docx.Document()
    sec = doc.sections[0]
    sec.page_width = Inches(8.27)   # A4
    sec.page_height = Inches(11.69)

    def set_rtl(p):
        ppr = p._p.get_or_add_pPr()
        bidi = OxmlElement("w:bidi")
        bidi.set(qn("w:val"), "1")
        ppr.append(bidi)

    h = doc.add_heading("سند آزمایشی ورد — PageStudio DOCX", level=1)
    set_rtl(h)

    p1 = doc.add_paragraph()
    set_rtl(p1)
    r1 = p1.add_run("این فایل DOCX شامل متن فارسی با نیم‌فاصله (می‌تواند، صفحه‌آرایی)، پاراگراف انگلیسی، تصویر جاسازی‌شده و جدول ساختاری است.")
    r1.font.size = Pt(12)
    r1.font.color.rgb = RGBColor(0x1E, 0x29, 0x3B)

    p2 = doc.add_paragraph()
    r2 = p2.add_run("English paragraph inside DOCX: Embedded images and tables are reconstructed as independent editable objects.")
    r2.bold = True
    r2.font.size = Pt(11)

    doc.add_picture(str(chart_path), width=Inches(5.2))

    tbl = doc.add_table(rows=3, cols=3)
    data = [
        ["شاخص", "مقدار", "واحد"],
        ["تعداد صفحات", "۲", "صفحه"],
        ["کیفیت خروجی", "۳۰۰", "DPI"],
    ]
    for r_i, row in enumerate(data):
        for c_i, val in enumerate(row):
            tbl.rows[r_i].cells[c_i].text = val

    out = SAMPLES_DIR / "sample_persian_english.docx"
    doc.save(out)
    return out


def generate_sample_txt() -> Path:
    content = (
        "راهنمای سریع استودیو صفحه‌آرایی PageStudio\n\n"
        "این فایل متنی ساده شامل چندین پاراگراف فارسی و انگلیسی است تا قابلیت صفحه‌بندی خودکار "
        "و تشخیص جهت راست‌به‌چپ (RTL) و نیم‌فاصله بررسی شود.\n\n"
        "PageStudio keeps every imported page editable so users can adjust typography, replace images, "
        "and export print-ready PDF files without external AI API keys."
    )
    out = SAMPLES_DIR / "sample_notes_persian.txt"
    out.write_text(content, encoding="utf-8")
    return out


def generate_all() -> dict[str, Path]:
    chart_path = SAMPLES_DIR / "sample_photo_1.png"
    badge_path = SAMPLES_DIR / "sample_photo_2.png"
    chart_png = make_chart_png(chart_path)
    badge_png = make_badge_png(badge_path)
    persian_pdf = generate_persian_report_pdf(chart_png)
    mixed_pdf = generate_mixed_orientation_pdf(badge_png)
    scanned_pdf = generate_scanned_pdf(persian_pdf)
    sample_docx = generate_sample_docx(chart_path)
    sample_txt = generate_sample_txt()
    return {
        "photo1": chart_path,
        "photo2": badge_path,
        "persian_pdf": persian_pdf,
        "mixed_pdf": mixed_pdf,
        "scanned_pdf": scanned_pdf,
        "docx": sample_docx,
        "txt": sample_txt,
    }


if __name__ == "__main__":
    created = generate_all()
    for k, p in created.items():
        print(f"Generated {k}: {p} ({p.stat().st_size} bytes)")
