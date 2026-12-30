from __future__ import annotations

from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[2]
BACKEND_DIR = ROOT_DIR / "backend"
DATA_DIR = ROOT_DIR / "data"
PROJECTS_DIR = DATA_DIR / "projects"
EXPORTS_DIR = DATA_DIR / "exports"
BUNDLED_FONTS_DIR = BACKEND_DIR / "assets" / "fonts"
FRONTEND_DIST_DIR = ROOT_DIR / "frontend" / "dist"

for _d in (DATA_DIR, PROJECTS_DIR, EXPORTS_DIR, BUNDLED_FONTS_DIR):
    _d.mkdir(parents=True, exist_ok=True)

PT_TO_MM = 25.4 / 72.0
MM_TO_PT = 72.0 / 25.4
PX_PER_MM = 96.0 / 25.4  # CSS standard 96 DPI

PAPER_SIZES_MM: dict[str, tuple[float, float]] = {
    "A4": (210.0, 297.0),
    "A5": (148.0, 210.0),
    "A3": (297.0, 420.0),
    "Letter": (215.9, 279.4),
    "Legal": (215.9, 355.6),
}


def detect_paper_preset(width_mm: float, height_mm: float, tolerance: float = 3.0) -> tuple[str, str]:
    orientation = "landscape" if width_mm > height_mm else "portrait"
    short_side, long_side = sorted((width_mm, height_mm))
    for name, (pw, ph) in PAPER_SIZES_MM.items():
        if abs(short_side - pw) <= tolerance and abs(long_side - ph) <= tolerance:
            return name, orientation
    return "Custom", orientation
