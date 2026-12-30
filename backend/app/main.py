from __future__ import annotations

import io
import json
import mimetypes
import uuid
from pathlib import Path
from typing import Any, Optional

import cv2
import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from PIL import Image
from pydantic import BaseModel

from .capabilities import get_environment_capabilities
from .config import BUNDLED_FONTS_DIR, EXPORTS_DIR, FRONTEND_DIST_DIR
from .fonts_service import create_font_record, get_bundled_fonts
from .importer import (
    import_docx_bytes,
    import_images_bytes,
    import_pdf_bytes,
    import_txt_bytes,
)
from .models import ExportPdfRequest, ProjectDocument
from .pdf_exporter import export_project_to_pdf
from .svg_exporter import export_project_to_illustrator_package
from .storage import (
    delete_project_dir,
    duplicate_project_dir,
    export_pagesstudio_archive,
    import_pagesstudio_archive,
    list_projects_summary,
    load_project_document,
    resolve_asset_path,
    save_asset_bytes,
    save_project_document,
)
from .verifier import compare_pdfs_visually

app = FastAPI(
    title="PageStudio Local Document Backend",
    version="1.0.0",
    description="Local-first, zero-external-API document import, reconstruction, and deterministic PDF export service.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-PageStudio-Validation", "Content-Disposition"],
)


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "service": "pagestudio-backend", "version": "1.0.0"}


@app.get("/api/capabilities")
def capabilities() -> dict[str, Any]:
    caps = get_environment_capabilities()
    caps["bundledFonts"] = [f.model_dump() for f in get_bundled_fonts()]
    return caps


@app.get("/api/bundled-fonts/{filename}")
def get_bundled_font(filename: str):
    safe_name = Path(filename).name
    target = BUNDLED_FONTS_DIR / safe_name
    if not target.exists():
        ed_target = BUNDLED_FONTS_DIR / "editorial" / safe_name
        if ed_target.exists():
            target = ed_target
        else:
            raise HTTPException(status_code=404, detail="Bundled font file not found")
    mime = "font/woff2" if safe_name.endswith(".woff2") else "font/ttf"
    return FileResponse(target, media_type=mime)


# ---------------------------------------------------------------------------
# Projects CRUD & Native .pagesstudio Archives
# ---------------------------------------------------------------------------


@app.get("/api/projects")
def list_projects() -> dict[str, Any]:
    return {"projects": list_projects_summary()}


@app.post("/api/projects")
def create_or_save_project(project: ProjectDocument) -> ProjectDocument:
    return save_project_document(project)


@app.get("/api/projects/{project_id}")
def get_project(project_id: str) -> ProjectDocument:
    proj = load_project_document(project_id)
    if proj is None:
        raise HTTPException(status_code=404, detail="Project not found")
    return proj


@app.put("/api/projects/{project_id}")
def update_project(project_id: str, project: ProjectDocument) -> ProjectDocument:
    if project.id != project_id:
        project.id = project_id
    return save_project_document(project)


@app.delete("/api/projects/{project_id}")
def delete_project(project_id: str) -> dict[str, Any]:
    deleted = delete_project_dir(project_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Project not found")
    return {"deleted": True, "id": project_id}


class DuplicateRequest(BaseModel):
    name: Optional[str] = None


@app.post("/api/projects/{project_id}/duplicate")
def duplicate_project(project_id: str, req: DuplicateRequest | None = None) -> ProjectDocument:
    dup = duplicate_project_dir(project_id, req.name if req else None)
    if dup is None:
        raise HTTPException(status_code=404, detail="Project not found")
    return dup


@app.get("/api/projects/{project_id}/archive")
def download_project_archive(project_id: str):
    try:
        data = export_pagesstudio_archive(project_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return Response(
        content=data,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{project_id}.pagesstudio"',
        },
    )


@app.post("/api/projects/{project_id}/archive")
def export_project_archive_with_state(project_id: str, project: ProjectDocument):
    project.id = project_id
    data = export_pagesstudio_archive(project_id, inline_project=project)
    return Response(
        content=data,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{project_id}.pagesstudio"',
        },
    )


@app.post("/api/projects/import-archive")
async def upload_project_archive(file: UploadFile = File(...)) -> ProjectDocument:
    data = await file.read()
    try:
        return import_pagesstudio_archive(data)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid .pagesstudio archive: {exc}") from exc


# ---------------------------------------------------------------------------
# Assets, Custom Fonts & Background Region Extraction
# ---------------------------------------------------------------------------


@app.get("/api/projects/{project_id}/assets/{asset_id}")
def get_project_asset(project_id: str, asset_id: str):
    fp = resolve_asset_path(project_id, asset_id)
    if not fp or not fp.exists():
        raise HTTPException(status_code=404, detail="Asset not found")
    mime = mimetypes.guess_type(fp.name)[0] or "application/octet-stream"
    return FileResponse(fp, media_type=mime)


@app.post("/api/projects/{project_id}/assets")
async def upload_project_asset(
    project_id: str,
    file: UploadFile = File(...),
    kind: str = Form("image"),
):
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Empty file")
    filename = file.filename or "upload.png"
    mime = file.content_type or mimetypes.guess_type(filename)[0] or "application/octet-stream"
    nat_w: Optional[int] = None
    nat_h: Optional[int] = None
    if mime.startswith("image/"):
        try:
            pil = Image.open(io.BytesIO(data))
            nat_w, nat_h = pil.size
        except Exception:
            pass

    record, _ = save_asset_bytes(
        project_id,
        data,
        filename,
        kind=kind,
        mime_type=mime,
        width=nat_w,
        height=nat_h,
    )
    proj = load_project_document(project_id)
    if proj is not None:
        proj.assets[record.id] = record
        save_project_document(proj)
    return record


@app.post("/api/projects/{project_id}/fonts")
async def upload_project_font(project_id: str, file: UploadFile = File(...)):
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Empty font file")
    filename = file.filename or "custom-font.ttf"
    ext = Path(filename).suffix.lower()
    if ext not in {".ttf", ".otf", ".woff", ".woff2"}:
        raise HTTPException(
            status_code=400,
            detail="Unsupported font format. Please upload TTF, OTF, WOFF, or WOFF2.",
        )

    mime_map = {
        ".ttf": "font/ttf",
        ".otf": "font/otf",
        ".woff": "font/woff",
        ".woff2": "font/woff2",
    }
    asset_rec, _ = save_asset_bytes(
        project_id,
        data,
        filename,
        kind="font",
        mime_type=mime_map.get(ext, "application/octet-stream"),
    )
    font_rec = create_font_record(data, filename, asset_rec.id)

    proj = load_project_document(project_id)
    if proj is not None:
        proj.assets[asset_rec.id] = asset_rec
        proj.fonts.append(font_rec)
        save_project_document(proj)

    return {"font": font_rec, "asset": asset_rec}


class ExtractRegionRequest(BaseModel):
    sourceAssetId: str
    # Normalized coordinates 0..1 relative to the source image/page
    xRatio: float
    yRatio: float
    wRatio: float
    hRatio: float
    inpaintBackground: bool = False


@app.post("/api/projects/{project_id}/extract-region")
def extract_image_region(project_id: str, req: ExtractRegionRequest):
    """Crop a user-selected region from a scanned/background image into an editable image object,
    and optionally produce a non-destructive OpenCV-inpainted clean background copy."""
    src_path = resolve_asset_path(project_id, req.sourceAssetId)
    if not src_path or not src_path.exists():
        raise HTTPException(status_code=404, detail="Source background asset not found")

    pil = Image.open(src_path).convert("RGBA")
    iw, ih = pil.size
    x0 = max(0, min(iw - 1, int(round(req.xRatio * iw))))
    y0 = max(0, min(ih - 1, int(round(req.yRatio * ih))))
    x1 = max(x0 + 2, min(iw, int(round((req.xRatio + req.wRatio) * iw))))
    y1 = max(y0 + 2, min(ih, int(round((req.yRatio + req.hRatio) * ih))))

    cropped = pil.crop((x0, y0, x1, y1))
    buf = io.BytesIO()
    cropped.save(buf, format="PNG")
    region_asset, _ = save_asset_bytes(
        project_id,
        buf.getvalue(),
        f"region_{uuid.uuid4().hex[:6]}.png",
        kind="image",
        mime_type="image/png",
        width=cropped.width,
        height=cropped.height,
    )

    inpainted_asset = None
    if req.inpaintBackground:
        rgb = np.asarray(pil.convert("RGB"))
        bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
        mask = np.zeros((ih, iw), dtype=np.uint8)
        mask[y0:y1, x0:x1] = 255
        repaired_bgr = cv2.inpaint(bgr, mask, 5, cv2.INPAINT_TELEA)
        repaired_rgb = cv2.cvtColor(repaired_bgr, cv2.COLOR_BGR2RGB)
        rep_buf = io.BytesIO()
        Image.fromarray(repaired_rgb).save(rep_buf, format="PNG")
        inpainted_asset, _ = save_asset_bytes(
            project_id,
            rep_buf.getvalue(),
            f"bg_inpainted_{uuid.uuid4().hex[:6]}.png",
            kind="background",
            mime_type="image/png",
            width=iw,
            height=ih,
        )

    proj = load_project_document(project_id)
    if proj is not None:
        proj.assets[region_asset.id] = region_asset
        if inpainted_asset is not None:
            proj.assets[inpainted_asset.id] = inpainted_asset
        save_project_document(proj)

    return {
        "regionAsset": region_asset,
        "inpaintedBackgroundAsset": inpainted_asset,
    }


# ---------------------------------------------------------------------------
# Document Import Engine
# ---------------------------------------------------------------------------


@app.post("/api/import")
async def import_document(
    files: list[UploadFile] = File(...),
    projectName: Optional[str] = Form(None),
    pagePreset: str = Form("A4"),
    runOcr: bool = Form(True),
):
    if not files:
        raise HTTPException(status_code=400, detail="No files provided")

    loaded: list[tuple[bytes, str, str]] = []
    for f in files:
        raw = await f.read()
        if not raw:
            continue
        fname = f.filename or "document"
        mime = f.content_type or mimetypes.guess_type(fname)[0] or "application/octet-stream"
        loaded.append((raw, fname, mime))

    if not loaded:
        raise HTTPException(status_code=400, detail="Uploaded files are empty")

    first_bytes, first_name, _ = loaded[0]
    ext = Path(first_name).suffix.lower()

    try:
        if ext == ".pagesstudio":
            return import_pagesstudio_archive(first_bytes)
        if ext == ".pdf":
            return import_pdf_bytes(
                first_bytes,
                first_name,
                project_name=projectName,
                run_ocr_if_scanned=runOcr,
            )
        if ext == ".docx":
            return import_docx_bytes(
                first_bytes,
                first_name,
                project_name=projectName,
            )
        if ext in {".jpg", ".jpeg", ".png", ".webp"}:
            return import_images_bytes(
                loaded,
                project_name=projectName,
                page_preset=pagePreset,
                run_ocr=runOcr,
            )
        if ext == ".txt":
            return import_txt_bytes(
                first_bytes,
                first_name,
                project_name=projectName,
            )
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Document import failed: {exc}") from exc

    raise HTTPException(
        status_code=400,
        detail=f"Unsupported file format '{ext}'. Supported: PDF, DOCX, JPG, JPEG, PNG, WebP, TXT, .pagesstudio",
    )


# ---------------------------------------------------------------------------
# Deterministic PDF Export & Visual Comparison
# ---------------------------------------------------------------------------


@app.post("/api/export/pdf")
def export_pdf(req: ExportPdfRequest):
    try:
        pdf_bytes, validation = export_project_to_pdf(
            req.project,
            req.options,
            inline_assets=req.inlineAssets,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"PDF export failed: {exc}") from exc

    # Save latest export copy inside exports/ for optional comparison
    export_file = EXPORTS_DIR / f"{req.project.id}_latest.pdf"
    export_file.write_bytes(pdf_bytes)

    safe_ascii_name = "".join(c if c.isascii() and (c.isalnum() or c in "-_ ") else "_" for c in req.project.name).strip() or "pagestudio-export"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{safe_ascii_name}.pdf"',
            "X-PageStudio-Validation": json.dumps(validation, ensure_ascii=True),
        },
    )


@app.post("/api/export/illustrator")
def export_illustrator_svg(req: ExportPdfRequest):
    """Export Adobe Illustrator-ready layered SVG (single .svg or multi-page .zip) with 0 AI tokens."""
    try:
        data, media_type, filename = export_project_to_illustrator_package(
            req.project,
            req.options,
            inline_assets=req.inlineAssets,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Illustrator SVG export failed: {exc}") from exc

    return Response(
        content=data,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
        },
    )


@app.post("/api/verify/compare")
async def verify_compare_pdfs(
    sourcePdf: UploadFile = File(...),
    exportedPdf: UploadFile = File(...),
):
    src_bytes = await sourcePdf.read()
    exp_bytes = await exportedPdf.read()
    try:
        report = compare_pdfs_visually(src_bytes, exp_bytes)
        return JSONResponse(report)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Visual comparison failed: {exc}") from exc


# Serve built frontend automatically in production single-server mode
if FRONTEND_DIST_DIR.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST_DIR), html=True), name="frontend")
