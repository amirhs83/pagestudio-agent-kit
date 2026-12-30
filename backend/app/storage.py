from __future__ import annotations

import hashlib
import io
import json
import mimetypes
import re
import shutil
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from .config import PROJECTS_DIR
from .models import AssetRecord, ProjectDocument


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _safe_filename(name: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._\-\u0600-\u06FF]+", "_", name).strip("_")
    return cleaned or "file.bin"


def project_dir(project_id: str) -> Path:
    safe_id = re.sub(r"[^A-Za-z0-9_-]", "", project_id)
    if not safe_id:
        raise ValueError("Invalid project ID")
    return PROJECTS_DIR / safe_id


def ensure_project_dirs(project_id: str) -> tuple[Path, Path, Path]:
    pdir = project_dir(project_id)
    assets_dir = pdir / "assets"
    source_dir = pdir / "source"
    assets_dir.mkdir(parents=True, exist_ok=True)
    source_dir.mkdir(parents=True, exist_ok=True)
    return pdir, assets_dir, source_dir


def save_asset_bytes(
    project_id: str,
    data: bytes,
    filename: str,
    kind: str,
    mime_type: Optional[str] = None,
    width: Optional[int] = None,
    height: Optional[int] = None,
    meta: Optional[dict] = None,
    asset_id: Optional[str] = None,
) -> tuple[AssetRecord, Path]:
    _, assets_dir, source_dir = ensure_project_dirs(project_id)
    aid = asset_id or f"asset-{uuid.uuid4().hex[:12]}"
    safe_name = _safe_filename(filename)
    guessed_mime = mime_type or mimetypes.guess_type(safe_name)[0] or "application/octet-stream"

    if kind == "source-document":
        target = source_dir / f"{aid}_{safe_name}"
    else:
        target = assets_dir / f"{aid}_{safe_name}"

    target.write_bytes(data)

    record = AssetRecord(
        id=aid,
        kind=kind,  # type: ignore[arg-type]
        filename=safe_name,
        mimeType=guessed_mime,
        sizeBytes=len(data),
        width=width,
        height=height,
        url=f"/api/projects/{project_id}/assets/{aid}",
        meta=meta or {},
    )
    return record, target


def resolve_asset_path(project_id: str, asset_id: str) -> Optional[Path]:
    pdir = project_dir(project_id)
    for folder in (pdir / "assets", pdir / "source"):
        if not folder.exists():
            continue
        matches = list(folder.glob(f"{asset_id}_*"))
        if matches:
            return matches[0]
    return None


def compute_sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def save_project_document(project: ProjectDocument) -> ProjectDocument:
    pdir, _, _ = ensure_project_dirs(project.id)
    project.updatedAt = utc_now_iso()
    project_file = pdir / "project.json"
    tmp_file = pdir / "project.json.tmp"
    tmp_file.write_text(project.model_dump_json(indent=2), encoding="utf-8")
    tmp_file.replace(project_file)
    return project


def load_project_document(project_id: str) -> Optional[ProjectDocument]:
    pfile = project_dir(project_id) / "project.json"
    if not pfile.exists():
        return None
    raw = json.loads(pfile.read_text(encoding="utf-8"))
    return ProjectDocument.model_validate(raw)


def list_projects_summary() -> list[dict]:
    summaries: list[dict] = []
    if not PROJECTS_DIR.exists():
        return summaries
    for pdir in PROJECTS_DIR.iterdir():
        if not pdir.is_dir():
            continue
        pfile = pdir / "project.json"
        if not pfile.exists():
            continue
        try:
            data = json.loads(pfile.read_text(encoding="utf-8"))
            pages = data.get("pages", [])
            thumb_id = data.get("thumbnailAssetId")
            if not thumb_id and pages:
                thumb_id = pages[0].get("sourcePreviewAssetId")
            summaries.append(
                {
                    "id": data["id"],
                    "name": data.get("name", "Untitled"),
                    "description": data.get("description", ""),
                    "pageCount": len(pages),
                    "updatedAt": data.get("updatedAt", ""),
                    "createdAt": data.get("createdAt", ""),
                    "sourceFilename": (data.get("sourceFile") or {}).get("filename"),
                    "thumbnailUrl": f"/api/projects/{data['id']}/assets/{thumb_id}" if thumb_id else None,
                    "defaultLanguage": data.get("defaultLanguage", "fa"),
                }
            )
        except Exception:
            continue
    summaries.sort(key=lambda item: item.get("updatedAt", ""), reverse=True)
    return summaries


def delete_project_dir(project_id: str) -> bool:
    pdir = project_dir(project_id)
    if pdir.exists():
        shutil.rmtree(pdir, ignore_errors=True)
        return True
    return False


def duplicate_project_dir(project_id: str, new_name: Optional[str] = None) -> Optional[ProjectDocument]:
    orig = load_project_document(project_id)
    if orig is None:
        return None
    new_id = f"proj-{uuid.uuid4().hex[:12]}"
    src_dir = project_dir(project_id)
    dst_dir = project_dir(new_id)
    shutil.copytree(src_dir, dst_dir)

    dup = orig.model_copy(deep=True)
    dup.id = new_id
    dup.name = new_name or f"{orig.name} (کپی)"
    dup.createdAt = utc_now_iso()
    dup.updatedAt = utc_now_iso()
    for asset in dup.assets.values():
        asset.url = f"/api/projects/{new_id}/assets/{asset.id}"
    save_project_document(dup)
    return dup


def export_pagesstudio_archive(project_id: str, inline_project: Optional[ProjectDocument] = None) -> bytes:
    """Create a self-contained .pagesstudio ZIP archive containing project.json, assets, fonts, and untouched source."""
    proj = inline_project or load_project_document(project_id)
    if proj is None:
        raise FileNotFoundError(f"Project {project_id} not found")
    save_project_document(proj)
    pdir = project_dir(project_id)

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        manifest = {
            "format": "pagesstudio-archive",
            "version": "1.0.0",
            "projectId": proj.id,
            "name": proj.name,
            "exportedAt": utc_now_iso(),
            "pageCount": len(proj.pages),
            "assetCount": len(proj.assets),
        }
        zf.writestr("manifest.json", json.dumps(manifest, indent=2, ensure_ascii=False))
        zf.writestr("project.json", proj.model_dump_json(indent=2))

        for sub in ("assets", "source"):
            sub_path = pdir / sub
            if sub_path.exists():
                for fp in sub_path.rglob("*"):
                    if fp.is_file():
                        arcname = f"{sub}/{fp.relative_to(sub_path).as_posix()}"
                        zf.write(fp, arcname)
    return buf.getvalue()


def import_pagesstudio_archive(archive_bytes: bytes) -> ProjectDocument:
    """Import a .pagesstudio ZIP archive into local project storage with a fresh unique project ID."""
    with zipfile.ZipFile(io.BytesIO(archive_bytes), "r") as zf:
        if "project.json" not in zf.namelist():
            raise ValueError("Invalid .pagesstudio archive: missing project.json")
        raw = json.loads(zf.read("project.json").decode("utf-8"))
        proj = ProjectDocument.model_validate(raw)

        new_id = f"proj-{uuid.uuid4().hex[:12]}"
        pdir, assets_dir, source_dir = ensure_project_dirs(new_id)

        for member in zf.namelist():
            if member.startswith("assets/") and not member.endswith("/"):
                rel = Path(member).name
                (assets_dir / rel).write_bytes(zf.read(member))
            elif member.startswith("source/") and not member.endswith("/"):
                rel = Path(member).name
                (source_dir / rel).write_bytes(zf.read(member))

        proj.id = new_id
        proj.updatedAt = utc_now_iso()
        for asset in proj.assets.values():
            asset.url = f"/api/projects/{new_id}/assets/{asset.id}"

        save_project_document(proj)
        return proj
