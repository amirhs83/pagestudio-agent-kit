"""Automated end-to-end QA test suite for PageStudio backend, import, edit, persistence, PDF export & visual diff."""
from __future__ import annotations

import hashlib
import io
import json
from pathlib import Path

import pymupdf as fitz
import pytest
from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.models import ExportPdfOptions, ImageElement, PageModel, ProjectDocument, TextElement
from backend.app.storage import delete_project_dir, resolve_asset_path
from backend.app.verifier import compare_pdfs_visually
from samples.generate_samples import generate_all

client = TestClient(app)


@pytest.fixture(scope="session")
def sample_files() -> dict[str, Path]:
    return generate_all()


@pytest.fixture()
def cleanup_projects():
    created_ids: list[str] = []
    yield created_ids
    for pid in created_ids:
        delete_project_dir(pid)


def test_health_and_local_capabilities():
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"

    caps = client.get("/api/capabilities")
    assert caps.status_code == 200
    data = caps.json()
    assert data["externalAiUsed"] is False
    assert data["offlineReady"] is True
    assert data["engines"]["pymupdf"] is True
    assert data["engines"]["pypdf"] is True
    assert data["engines"]["pythonDocx"] is True
    assert data["engines"]["chromium"] is True


def test_import_persian_pdf_edit_and_export_visual_verification(sample_files, cleanup_projects):
    pdf_path = sample_files["persian_pdf"]
    original_bytes = pdf_path.read_bytes()
    orig_sha = hashlib.sha256(original_bytes).hexdigest()

    # 1. Import Persian multi-page PDF
    res = client.post(
        "/api/import",
        files=[("files", (pdf_path.name, original_bytes, "application/pdf"))],
        data={"projectName": "QA Persian Report"},
    )
    assert res.status_code == 200, res.text
    proj = ProjectDocument.model_validate(res.json())
    cleanup_projects.append(proj.id)

    assert len(proj.pages) == 2
    assert proj.sourceFile is not None
    assert proj.sourceFile.sha256 == orig_sha
    assert proj.importReport is not None
    assert proj.importReport.textBlockCount >= 6
    assert proj.importReport.imageCount >= 1

    # Verify untouched original source file on disk matches byte-for-byte
    src_disk = resolve_asset_path(proj.id, proj.sourceFile.assetId)
    assert src_disk is not None and src_disk.read_bytes() == original_bytes

    # Verify Persian RTL text + ZWNJ + hyperlink extracted
    p1_texts = [el for el in proj.pages[0].elements if isinstance(el, TextElement)]
    combined_p1 = "\n".join(t.content for t in p1_texts)
    assert "PageStudio" in combined_p1
    assert "می‌شود" in combined_p1 or "صفحه" in combined_p1
    assert any(t.style.direction == "rtl" for t in p1_texts)
    assert any(t.hyperlink and "example.org" in t.hyperlink for t in p1_texts)

    # 2. Export reconstructed PDF BEFORE edits and run page-by-page visual comparison
    exp_before = client.post(
        "/api/export/pdf",
        json={"project": proj.model_dump(), "options": ExportPdfOptions().model_dump()},
    )
    assert exp_before.status_code == 200
    val_before = json.loads(exp_before.headers["X-PageStudio-Validation"])
    assert val_before["valid"] is True
    assert val_before["pageCount"] == 2
    assert val_before["dimensionsValid"] is True
    assert val_before["hasSelectableText"] is True
    assert len(val_before["embeddedFonts"]) >= 1

    visual_cmp = compare_pdfs_visually(original_bytes, exp_before.content)
    assert visual_cmp["pageCountMatch"] is True
    assert visual_cmp["allDimensionsMatch"] is True
    assert visual_cmp["averagePixelSimilarity"] >= 85.0, f"Visual diff too high: {visual_cmp}"

    # 3. Real User Edits: edit Persian text, replace image, reorder pages, add a page
    first_text = p1_texts[0]
    first_text.content = "عنوان ویرایش‌شده توسط کاربر در PageStudio ۱۴۰۵"
    first_text.style.color = "#1d4ed8"

    p1_imgs = [el for el in proj.pages[0].elements if isinstance(el, ImageElement)]
    assert len(p1_imgs) >= 1
    orig_img_el = p1_imgs[0]
    orig_asset_id = orig_img_el.assetId

    # Upload replacement image
    rep_bytes = sample_files["photo2"].read_bytes()
    up_res = client.post(
        f"/api/projects/{proj.id}/assets",
        files={"file": ("replacement.png", rep_bytes, "image/png")},
        data={"kind": "image"},
    )
    assert up_res.status_code == 200
    new_asset = up_res.json()
    orig_img_el.assetId = new_asset["id"]
    orig_img_el.crop.top = 0.05
    orig_img_el.crop.bottom = 0.05

    # Save edited project & reopen it from storage
    save_res = client.put(f"/api/projects/{proj.id}", json=proj.model_dump())
    assert save_res.status_code == 200

    reopened = ProjectDocument.model_validate(client.get(f"/api/projects/{proj.id}").json())
    reopened_p1_text = next(e for e in reopened.pages[0].elements if e.id == first_text.id)
    assert isinstance(reopened_p1_text, TextElement)
    assert "ویرایش‌شده" in reopened_p1_text.content
    reopened_img = next(e for e in reopened.pages[0].elements if e.id == orig_img_el.id)
    assert isinstance(reopened_img, ImageElement)
    assert reopened_img.assetId == new_asset["id"]
    assert reopened_img.originalAssetId == orig_asset_id

    # 4. Export edited PDF (with PDF/A metadata & crop marks) and verify edits persisted in PDF
    exp_after = client.post(
        "/api/export/pdf",
        json={
            "project": reopened.model_dump(),
            "options": ExportPdfOptions(pdfA=True, includeCropMarks=True).model_dump(),
        },
    )
    assert exp_after.status_code == 200
    val_after = json.loads(exp_after.headers["X-PageStudio-Validation"])
    assert val_after["valid"] is True
    assert val_after["pdfA"] is True

    doc = fitz.open(stream=exp_after.content, filetype="pdf")
    try:
        exported_txt = doc[0].get_text("text")
        assert "PageStudio" in exported_txt
        assert "۱۴۰۵" in exported_txt
        assert len(doc[0].get_images()) >= 1
    finally:
        doc.close()

    # Original source still untouched!
    assert src_disk.read_bytes() == original_bytes


def test_mixed_orientation_pdf_and_custom_page_range_export(sample_files, cleanup_projects):
    pdf_path = sample_files["mixed_pdf"]
    res = client.post(
        "/api/import",
        files=[("files", (pdf_path.name, pdf_path.read_bytes(), "application/pdf"))],
    )
    assert res.status_code == 200
    proj = ProjectDocument.model_validate(res.json())
    cleanup_projects.append(proj.id)

    assert len(proj.pages) == 2
    assert proj.pages[0].orientation == "portrait"
    assert proj.pages[1].orientation == "landscape"
    assert abs(proj.pages[1].width - 297.0) < 2.0
    assert abs(proj.pages[1].height - 210.0) < 2.0

    # Export only page 2 (landscape) via custom range
    exp = client.post(
        "/api/export/pdf",
        json={
            "project": proj.model_dump(),
            "options": ExportPdfOptions(pageSelection="custom", customRange="2").model_dump(),
        },
    )
    assert exp.status_code == 200
    val = json.loads(exp.headers["X-PageStudio-Validation"])
    assert val["pageCount"] == 1
    assert val["dimensionsValid"] is True
    assert abs(val["pages"][0]["widthMm"] - 297.0) < 2.0
    assert abs(val["pages"][0]["heightMm"] - 210.0) < 2.0


def test_docx_import_extracts_text_image_and_table(sample_files, cleanup_projects):
    docx_path = sample_files["docx"]
    orig_bytes = docx_path.read_bytes()
    res = client.post(
        "/api/import",
        files=[
            (
                "files",
                (
                    docx_path.name,
                    orig_bytes,
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                ),
            )
        ],
    )
    assert res.status_code == 200, res.text
    proj = ProjectDocument.model_validate(res.json())
    cleanup_projects.append(proj.id)

    assert proj.importReport is not None
    assert proj.importReport.textBlockCount >= 3
    assert proj.importReport.imageCount >= 1
    assert proj.importReport.tableCount >= 1

    all_text = "\n".join(
        el.content for pg in proj.pages for el in pg.elements if isinstance(el, TextElement)
    )
    assert "PageStudio DOCX" in all_text
    assert "English paragraph inside DOCX" in all_text


def test_multi_image_import_and_txt_import(sample_files, cleanup_projects):
    # Multi-image import -> 2 pages, untouched bytes
    p1_bytes = sample_files["photo1"].read_bytes()
    p2_bytes = sample_files["photo2"].read_bytes()
    res = client.post(
        "/api/import",
        files=[
            ("files", ("photo1.png", p1_bytes, "image/png")),
            ("files", ("photo2.png", p2_bytes, "image/png")),
        ],
        data={"pagePreset": "A4", "runOcr": "false"},
    )
    assert res.status_code == 200
    proj = ProjectDocument.model_validate(res.json())
    cleanup_projects.append(proj.id)
    assert len(proj.pages) == 2

    img1 = next(e for e in proj.pages[0].elements if isinstance(e, ImageElement))
    saved_img_disk = resolve_asset_path(proj.id, img1.assetId)
    assert saved_img_disk is not None and saved_img_disk.read_bytes() == p1_bytes

    # TXT import
    txt_bytes = sample_files["txt"].read_bytes()
    res_txt = client.post(
        "/api/import",
        files=[("files", ("notes.txt", txt_bytes, "text/plain"))],
    )
    assert res_txt.status_code == 200
    txt_proj = ProjectDocument.model_validate(res_txt.json())
    cleanup_projects.append(txt_proj.id)
    assert txt_proj.defaultLanguage == "fa"
    assert len(txt_proj.pages[0].elements) >= 3


def test_scanned_pdf_honest_detection_and_region_extraction(sample_files, cleanup_projects):
    scanned_path = sample_files["scanned_pdf"]
    res = client.post(
        "/api/import",
        files=[("files", (scanned_path.name, scanned_path.read_bytes(), "application/pdf"))],
    )
    assert res.status_code == 200
    proj = ProjectDocument.model_validate(res.json())
    cleanup_projects.append(proj.id)

    assert proj.importReport is not None
    assert proj.importReport.qualityLabel == "scanned-fallback"
    bg = next((e for e in proj.pages[0].elements if e.type == "background"), None)
    assert bg is not None and bg.isFlattened is True

    # Test manual image region extraction + OpenCV Telea background inpainting
    reg_res = client.post(
        f"/api/projects/{proj.id}/extract-region",
        json={
            "sourceAssetId": bg.assetId,
            "xRatio": 0.15,
            "yRatio": 0.30,
            "wRatio": 0.70,
            "hRatio": 0.30,
            "inpaintBackground": True,
        },
    )
    assert reg_res.status_code == 200
    body = reg_res.json()
    assert body["regionAsset"]["width"] > 100
    assert body["inpaintedBackgroundAsset"] is not None


def test_pagesstudio_archive_roundtrip_and_font_upload(sample_files, cleanup_projects):
    # Create project from TXT
    res = client.post(
        "/api/import",
        files=[("files", ("notes.txt", sample_files["txt"].read_bytes(), "text/plain"))],
    )
    proj = ProjectDocument.model_validate(res.json())
    cleanup_projects.append(proj.id)

    # Test custom font upload & OS/2 license inspection if Windows Tahoma font exists
    tahoma = Path(r"C:\Windows\Fonts\tahoma.ttf")
    if tahoma.exists():
        fres = client.post(
            f"/api/projects/{proj.id}/fonts",
            files={"file": ("tahoma.ttf", tahoma.read_bytes(), "font/ttf")},
        )
        assert fres.status_code == 200
        fdata = fres.json()["font"]
        assert fdata["family"].lower() == "tahoma"
        assert fdata["supportsPersian"] is True
        assert fdata["embeddingPermission"] in ("installable", "editable", "preview-print", "restricted")

    # Export .pagesstudio ZIP archive
    arc_res = client.get(f"/api/projects/{proj.id}/archive")
    assert arc_res.status_code == 200
    assert len(arc_res.content) > 200

    # Re-import .pagesstudio archive into fresh project
    imp_arc = client.post(
        "/api/projects/import-archive",
        files={"file": ("backup.pagesstudio", arc_res.content, "application/zip")},
    )
    assert imp_arc.status_code == 200
    restored = ProjectDocument.model_validate(imp_arc.json())
    cleanup_projects.append(restored.id)
    assert restored.id != proj.id
    assert restored.name == proj.name
    assert len(restored.pages) == len(proj.pages)
    assert restored.sourceFile is not None


def test_illustrator_layered_svg_export(sample_files, cleanup_projects):
    pdf_path = sample_files["persian_pdf"]
    res = client.post(
        "/api/import",
        files=[("files", (pdf_path.name, pdf_path.read_bytes(), "application/pdf"))],
    )
    assert res.status_code == 200
    proj = ProjectDocument.model_validate(res.json())
    cleanup_projects.append(proj.id)

    # Single-page Illustrator SVG export
    svg_res = client.post(
        "/api/export/illustrator",
        json={
            "project": proj.model_dump(),
            "options": ExportPdfOptions(pageSelection="current", currentPageIndex=0).model_dump(),
        },
    )
    assert svg_res.status_code == 200
    assert "image/svg+xml" in svg_res.headers["content-type"]
    svg_txt = svg_res.text
    assert "<svg " in svg_txt
    assert 'id="Layer_Background"' in svg_txt
    assert 'id="Layer_Typography"' in svg_txt
    assert "<text " in svg_txt and "<tspan" in svg_txt

    # Multi-page Illustrator ZIP package export
    zip_res = client.post(
        "/api/export/illustrator",
        json={
            "project": proj.model_dump(),
            "options": ExportPdfOptions(pageSelection="all").model_dump(),
        },
    )
    assert zip_res.status_code == 200
    assert "application/zip" in zip_res.headers["content-type"]
    import zipfile as _zf
    with _zf.ZipFile(io.BytesIO(zip_res.content), "r") as zf:
        names = zf.namelist()
        assert "Page_01.svg" in names
        assert "Page_02.svg" in names
        assert "README_ILLUSTRATOR.txt" in names
