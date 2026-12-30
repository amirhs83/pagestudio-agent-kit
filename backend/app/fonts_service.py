from __future__ import annotations

import io
import uuid
from pathlib import Path
from typing import Any

from fontTools.ttLib import TTFont

from .config import BUNDLED_FONTS_DIR
from .models import FontRecord

PERSIAN_SAMPLE_CODEPOINTS = [
    0x0627,  # ا
    0x0628,  # ب
    0x067E,  # پ
    0x0686,  # چ
    0x0698,  # ژ
    0x06A9,  # ک
    0x06AF,  # گ
    0x06CC,  # ی
    0x0645,  # م
    0x0646,  # ن
]

KNOWN_AVAILABLE_FONTS_LOWER = {
    "vazirmatn",
    "inter",
    "source sans 3",
    "jost",
    "source serif 4",
    "tahoma",
    "arial",
    "segoe ui",
    "calibri",
    "times new roman",
    "verdana",
    "georgia",
    "consolas",
    "courier new",
    "sans-serif",
    "serif",
    "monospace",
}

EDITORIAL_FONT_SPECS: list[tuple[str, int, str, str]] = [
    ("Source Sans 3", 300, "normal", "SourceSans3-Light.ttf"),
    ("Source Sans 3", 400, "normal", "SourceSans3-Regular.ttf"),
    ("Source Sans 3", 400, "italic", "SourceSans3-It.ttf"),
    ("Source Sans 3", 600, "normal", "SourceSans3-Semibold.ttf"),
    ("Source Sans 3", 600, "italic", "SourceSans3-SemiboldIt.ttf"),
    ("Source Sans 3", 700, "normal", "SourceSans3-Bold.ttf"),
    ("Source Sans 3", 700, "italic", "SourceSans3-BoldIt.ttf"),
    ("Source Sans 3", 900, "normal", "SourceSans3-Black.ttf"),
    ("Jost", 300, "normal", "Jost-Light.ttf"),
    ("Jost", 400, "normal", "Jost-Book.ttf"),
    ("Jost", 500, "normal", "Jost-Medium.ttf"),
    ("Jost", 600, "normal", "Jost-SemiBold.ttf"),
    ("Jost", 700, "normal", "Jost-Bold.ttf"),
    ("Source Serif 4", 400, "normal", "SourceSerif4-Regular.ttf"),
    ("Source Serif 4", 700, "normal", "SourceSerif4-Bold.ttf"),
]


def inspect_font_bytes(data: bytes, filename: str) -> dict[str, Any]:
    ext = Path(filename).suffix.lower().lstrip(".") or "ttf"
    result: dict[str, Any] = {
        "family": Path(filename).stem,
        "weight": 400,
        "style": "normal",
        "format": ext,
        "embeddingPermission": "unknown",
        "licenseNote": "",
        "supportsPersian": False,
        "glyphCount": 0,
    }
    try:
        tt = TTFont(io.BytesIO(data))
        # Family & subfamily from name table
        name_table = tt.get("name")
        if name_table:
            fam = name_table.getBestFamilyName()
            sub = name_table.getBestSubFamilyName()
            if fam:
                result["family"] = fam.strip()
            if sub and "italic" in sub.lower():
                result["style"] = "italic"
            # License description (nameID 13)
            for rec in name_table.names:
                if rec.nameID == 13:
                    try:
                        txt = rec.toUnicode().strip()
                        if txt:
                            result["licenseNote"] = txt[:240]
                            break
                    except Exception:
                        pass

        # Weight and fsType embedding rights from OS/2 table
        os2 = tt.get("OS/2")
        if os2 is not None:
            result["weight"] = int(getattr(os2, "usWeightClass", 400) or 400)
            fs_type = int(getattr(os2, "fsType", 0) or 0)
            embed_bits = fs_type & 0x0F
            if embed_bits == 0:
                result["embeddingPermission"] = "installable"
                if not result["licenseNote"]:
                    result["licenseNote"] = "Installable embedding permitted (OS/2 fsType=0)."
            elif embed_bits & 0x02:
                result["embeddingPermission"] = "restricted"
                result["licenseNote"] = (
                    "Restricted license embedding (OS/2 fsType=2): PDF font embedding may be restricted by the font vendor."
                )
            elif embed_bits & 0x08:
                result["embeddingPermission"] = "editable"
                if not result["licenseNote"]:
                    result["licenseNote"] = "Editable embedding permitted (OS/2 fsType=8)."
            elif embed_bits & 0x04:
                result["embeddingPermission"] = "preview-print"
                if not result["licenseNote"]:
                    result["licenseNote"] = "Preview & Print embedding permitted (OS/2 fsType=4)."

        # Check Persian glyph coverage via cmap
        cmap = tt.getBestCmap() or {}
        result["glyphCount"] = len(cmap)
        matched = sum(1 for cp in PERSIAN_SAMPLE_CODEPOINTS if cp in cmap)
        result["supportsPersian"] = matched >= 7
        tt.close()
    except Exception as exc:
        result["licenseNote"] = f"Metadata inspection partial: {exc}"

    return result


def get_bundled_fonts() -> list[FontRecord]:
    records: list[FontRecord] = [
        FontRecord(
            id="bundled-vazirmatn",
            family="Vazirmatn",
            weight=400,
            style="normal",
            filename="vazirmatn-arabic-400-normal.woff2",
            format="woff2",
            assetId="",
            embeddingPermission="installable",
            licenseNote="SIL Open Font License 1.1 (Bundled Local Persian/Latin Font)",
            supportsPersian=True,
            isSystem=False,
            isBundled=True,
        ),
        FontRecord(
            id="bundled-inter",
            family="Inter",
            weight=400,
            style="normal",
            filename="inter-latin-400-normal.woff2",
            format="woff2",
            assetId="",
            embeddingPermission="installable",
            licenseNote="SIL Open Font License 1.1 (Bundled Local Latin Font)",
            supportsPersian=False,
            isSystem=False,
            isBundled=True,
        ),
    ]
    ed_dir = BUNDLED_FONTS_DIR / "editorial"
    if (ed_dir / "SourceSans3-Regular.ttf").exists():
        records.append(
            FontRecord(
                id="bundled-source-sans-3",
                family="Source Sans 3",
                weight=400,
                style="normal",
                filename="SourceSans3-Regular.ttf",
                format="ttf",
                assetId="",
                embeddingPermission="installable",
                licenseNote="SIL Open Font License 1.1 (Adobe Source Sans 3 Editorial Print Font)",
                supportsPersian=False,
                isSystem=False,
                isBundled=True,
            )
        )
    if (ed_dir / "Jost-Light.ttf").exists():
        records.append(
            FontRecord(
                id="bundled-jost",
                family="Jost",
                weight=400,
                style="normal",
                filename="Jost-Book.ttf",
                format="ttf",
                assetId="",
                embeddingPermission="installable",
                licenseNote="SIL Open Font License 1.1 (Jost Geometric Editorial Display Font)",
                supportsPersian=False,
                isSystem=False,
                isBundled=True,
            )
        )
    if (ed_dir / "SourceSerif4-Regular.ttf").exists():
        records.append(
            FontRecord(
                id="bundled-source-serif-4",
                family="Source Serif 4",
                weight=400,
                style="normal",
                filename="SourceSerif4-Regular.ttf",
                format="ttf",
                assetId="",
                embeddingPermission="installable",
                licenseNote="SIL Open Font License 1.1 (Adobe Source Serif 4 Editorial Font)",
                supportsPersian=False,
                isSystem=False,
                isBundled=True,
            )
        )
    return records


def build_editorial_font_css(base_url: str = "", embed_data_uri: bool = False, relative_prefix: str = "") -> str:
    """Build @font-face rules for bundled local editorial TTF fonts (Source Sans 3, Jost, Source Serif 4)."""
    import base64

    ed_dir = BUNDLED_FONTS_DIR / "editorial"
    if not ed_dir.exists():
        return ""
    css_parts: list[str] = []
    for fam, weight, style, fname in EDITORIAL_FONT_SPECS:
        fpath = ed_dir / fname
        if not fpath.exists():
            continue
        if embed_data_uri:
            b64 = base64.b64encode(fpath.read_bytes()).decode("ascii")
            src_url = f"data:font/ttf;base64,{b64}"
        elif relative_prefix:
            src_url = f"{relative_prefix.rstrip('/')}/{fname}"
        elif base_url:
            src_url = f"{base_url}/api/bundled-fonts/{fname}"
        else:
            src_url = f"file:///{fpath.as_posix()}"
        css_parts.append(
            f"""@font-face {{
  font-family: '{fam}';
  font-style: {style};
  font-weight: {weight};
  font-display: swap;
  src: url('{src_url}') format('truetype');
}}"""
        )
    return "\n".join(css_parts)


def build_bundled_font_css(base_url: str = "") -> str:
    """Build @font-face rules pointing to local bundled font files (WOFF2/TTF)."""
    css_parts: list[str] = []
    # Vazirmatn weights
    for weight in (300, 400, 500, 600, 700, 800):
        for subset in ("arabic", "latin"):
            fname = f"vazirmatn-{subset}-{weight}-normal.woff2"
            fpath = BUNDLED_FONTS_DIR / fname
            if fpath.exists():
                url = f"{base_url}/api/bundled-fonts/{fname}" if base_url else f"file:///{fpath.as_posix()}"
                unicode_range = (
                    "U+0600-06FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FEFF"
                    if subset == "arabic"
                    else "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+2074, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD"
                )
                css_parts.append(
                    f"""@font-face {{
  font-family: 'Vazirmatn';
  font-style: normal;
  font-weight: {weight};
  font-display: swap;
  src: url('{url}') format('woff2');
  unicode-range: {unicode_range};
}}"""
                )
    # Inter weights
    for weight in (400, 500, 600, 700):
        fname = f"inter-latin-{weight}-normal.woff2"
        fpath = BUNDLED_FONTS_DIR / fname
        if fpath.exists():
            url = f"{base_url}/api/bundled-fonts/{fname}" if base_url else f"file:///{fpath.as_posix()}"
            css_parts.append(
                f"""@font-face {{
  font-family: 'Inter';
  font-style: normal;
  font-weight: {weight};
  font-display: swap;
  src: url('{url}') format('woff2');
}}"""
            )
    ed_css = build_editorial_font_css(base_url=base_url)
    if ed_css:
        css_parts.append(ed_css)
    return "\n".join(css_parts)


def map_pdf_font_name(raw_font: str, is_rtl: bool) -> tuple[str, bool]:
    """Map an extracted PDF font name to an available local font and report if original was missing."""
    if not raw_font:
        return ("Vazirmatn" if is_rtl else "Inter"), False
    # Strip PDF subset prefix like ABCDEF+FontName
    cleaned = raw_font.split("+")[-1].strip()
    lower = cleaned.lower()

    # Direct well-known mappings
    direct_map = {
        "vazirmatn": "Vazirmatn",
        "vazir": "Vazirmatn",
        "inter": "Inter",
        "tahoma": "Tahoma",
        "arial": "Arial",
        "segoeui": "Segoe UI",
        "segoe": "Segoe UI",
        "calibri": "Calibri",
        "timesnewroman": "Times New Roman",
        "times": "Times New Roman",
        "helvetica": "Arial",
        "verdana": "Verdana",
        "georgia": "Georgia",
        "consolas": "Consolas",
        "courier": "Courier New",
    }
    compact = lower.replace("-", "").replace("_", "").replace(" ", "")
    for key, mapped in direct_map.items():
        if key in compact:
            return mapped, False

    # Common Persian fonts that might not be installed on the machine
    persian_hints = ("nazanin", "mitra", "yekan", "iran", "shabnam", "sahel", "samim", "zar", "lotus", "roya", "dana", "peyda", "b_", "bnaz", "bmitra", "byekan")
    if any(h in compact for h in persian_hints) or is_rtl:
        return "Vazirmatn", True

    return "Inter", True


def create_font_record(data: bytes, filename: str, asset_id: str) -> FontRecord:
    info = inspect_font_bytes(data, filename)
    return FontRecord(
        id=f"font-{uuid.uuid4().hex[:10]}",
        family=info["family"],
        weight=info["weight"],
        style=info["style"],
        filename=filename,
        format=info["format"],
        assetId=asset_id,
        embeddingPermission=info["embeddingPermission"],
        licenseNote=info["licenseNote"],
        supportsPersian=info["supportsPersian"],
        isSystem=False,
        isBundled=False,
    )
