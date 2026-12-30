from __future__ import annotations

import os
import platform
import shutil
import subprocess
from pathlib import Path
from typing import Any


def find_chromium_executable() -> str | None:
    candidates = [
        os.environ.get("PAGESTUDIO_CHROME_PATH"),
        shutil.which("chrome"),
        shutil.which("chromium"),
        shutil.which("google-chrome"),
        shutil.which("msedge"),
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ]
    for c in candidates:
        if c and Path(c).exists():
            return str(Path(c))
    return None


def find_libreoffice() -> str | None:
    candidates = [
        shutil.which("soffice"),
        shutil.which("libreoffice"),
        r"C:\Program Files\LibreOffice\program\soffice.exe",
        r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
    ]
    for c in candidates:
        if c and Path(c).exists():
            return str(Path(c))
    return None


def find_tesseract() -> tuple[str | None, list[str]]:
    candidates = [
        shutil.which("tesseract"),
        r"C:\Program Files\Tesseract-OCR\tesseract.exe",
        r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe",
    ]
    exe = next((str(Path(c)) for c in candidates if c and Path(c).exists()), None)
    if not exe:
        return None, []
    try:
        res = subprocess.run(
            [exe, "--list-langs"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        lines = [ln.strip() for ln in (res.stdout + "\n" + res.stderr).splitlines()]
        langs = [
            ln
            for ln in lines
            if ln and not ln.lower().startswith("list of") and " " not in ln and len(ln) <= 12
        ]
        return exe, sorted(set(langs))
    except Exception:
        return exe, []


def check_ms_word_windows() -> bool:
    if platform.system() != "Windows":
        return False
    # Check registry for Word.Application CLSID without launching Word every request
    try:
        import winreg  # type: ignore

        with winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, r"Word.Application\CLSID"):
            return True
    except Exception:
        return False


def _has_module(name: str) -> bool:
    try:
        __import__(name)
        return True
    except Exception:
        return False


def discover_system_fonts() -> list[dict[str, Any]]:
    font_dirs: list[Path] = []
    if platform.system() == "Windows":
        win_fonts = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts"
        local_fonts = Path(os.environ.get("LOCALAPPDATA", "")) / "Microsoft" / "Windows" / "Fonts"
        font_dirs.extend([win_fonts, local_fonts])
    else:
        font_dirs.extend([Path("/usr/share/fonts"), Path.home() / ".local/share/fonts"])

    found: dict[str, dict[str, Any]] = {}
    for d in font_dirs:
        if not d.exists():
            continue
        for p in d.glob("*"):
            if p.suffix.lower() not in {".ttf", ".otf"}:
                continue
            stem = p.stem.lower()
            # Provide friendly known mappings for core Windows fonts
            known = {
                "tahoma": ("Tahoma", True),
                "arial": ("Arial", True),
                "segoeui": ("Segoe UI", True),
                "calibri": ("Calibri", True),
                "times": ("Times New Roman", True),
                "verdana": ("Verdana", False),
                "georgia": ("Georgia", False),
                "consola": ("Consolas", False),
                "cour": ("Courier New", True),
            }
            for prefix, (family, persian) in known.items():
                if stem == prefix and family not in found:
                    found[family] = {
                        "family": family,
                        "path": str(p),
                        "supportsPersian": persian,
                    }
    return list(found.values())


def get_environment_capabilities() -> dict[str, Any]:
    chrome_path = find_chromium_executable()
    soffice_path = find_libreoffice()
    tesseract_path, tesseract_langs = find_tesseract()
    ms_word = check_ms_word_windows()

    return {
        "os": platform.system(),
        "pythonVersion": platform.python_version(),
        "engines": {
            "pymupdf": _has_module("pymupdf"),
            "pypdf": _has_module("pypdf"),
            "pythonDocx": _has_module("docx"),
            "pillow": _has_module("PIL"),
            "opencv": _has_module("cv2"),
            "fontTools": _has_module("fontTools"),
            "playwright": _has_module("playwright"),
            "chromium": chrome_path is not None,
            "chromiumPath": chrome_path,
            "msWord": ms_word,
            "libreOffice": soffice_path is not None,
            "libreOfficePath": soffice_path,
            "tesseract": tesseract_path is not None,
            "tesseractPath": tesseract_path,
            "tesseractLanguages": tesseract_langs,
            "tesseractPersian": "fas" in tesseract_langs,
        },
        "docxStrategy": (
            "ms-word-com"
            if ms_word
            else ("libreoffice" if soffice_path else "native-python-docx")
        ),
        "pdfExportStrategy": (
            "playwright-chromium"
            if (_has_module("playwright") and chrome_path)
            else ("chrome-cli" if chrome_path else "pymupdf-fallback")
        ),
        "systemFonts": discover_system_fonts(),
        "externalAiUsed": False,
        "offlineReady": True,
    }
