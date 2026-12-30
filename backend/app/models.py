from __future__ import annotations

from typing import Any, Literal, Optional, Union
from pydantic import BaseModel, Field


class SourceElementMeta(BaseModel):
    origin: Literal[
        "pdf-text",
        "pdf-image",
        "pdf-vector",
        "pdf-background",
        "pdf-table",
        "docx-text",
        "docx-image",
        "docx-table",
        "image-import",
        "txt-import",
        "ocr",
        "scanned-fixed",
        "user",
    ] = "user"
    ocrConfidence: Optional[float] = None
    needsReview: bool = False
    originalFont: Optional[str] = None
    missingFont: bool = False
    isFlattened: bool = False
    note: Optional[str] = None
    tableMeta: Optional[dict[str, Any]] = None


class TextStyle(BaseModel):
    fontFamily: str = "Vazirmatn"
    fontSize: float = 12.0  # pt
    fontWeight: int = 400
    fontStyle: Literal["normal", "italic"] = "normal"
    textDecoration: Literal[
        "none", "underline", "line-through", "underline line-through"
    ] = "none"
    color: str = "#111827"
    backgroundColor: str = "transparent"
    lineHeight: float = 1.5
    letterSpacing: float = 0.0  # pt
    wordSpacing: float = 0.0  # pt
    paragraphSpacing: float = 4.0  # pt
    textAlign: Literal["right", "center", "left", "justify"] = "right"
    direction: Literal["rtl", "ltr", "auto"] = "rtl"
    verticalAlign: Literal["top", "middle", "bottom"] = "top"
    textIndent: float = 0.0  # mm
    paddingTop: float = 1.0  # mm
    paddingRight: float = 1.5  # mm
    paddingBottom: float = 1.0  # mm
    paddingLeft: float = 1.5  # mm


class CropBox(BaseModel):
    top: float = 0.0
    right: float = 0.0
    bottom: float = 0.0
    left: float = 0.0


class BaseElement(BaseModel):
    id: str
    pageId: str
    name: str
    x: float
    y: float
    width: float
    height: float
    rotation: float = 0.0
    zIndex: int = 0
    visible: bool = True
    locked: bool = False
    opacity: float = 1.0
    groupId: Optional[str] = None
    sourceMeta: Optional[SourceElementMeta] = None


class TextElement(BaseElement):
    type: Literal["text"] = "text"
    content: str = ""
    richHtml: Optional[str] = None
    style: TextStyle = Field(default_factory=TextStyle)
    overflowDetected: bool = False
    hyperlink: Optional[str] = None


class ImageElement(BaseElement):
    type: Literal["image", "image-region"] = "image"
    assetId: str
    originalAssetId: Optional[str] = None
    fit: Literal["contain", "cover", "fill"] = "contain"
    crop: CropBox = Field(default_factory=CropBox)
    flipX: bool = False
    flipY: bool = False
    lockAspectRatio: bool = True
    naturalWidth: int = 0
    naturalHeight: int = 0
    borderRadius: float = 0.0
    strokeColor: Optional[str] = None
    strokeWidth: float = 0.0


class ShapeElement(BaseElement):
    type: Literal["shape"] = "shape"
    shapeKind: Literal["rectangle", "rounded-rect", "ellipse", "table-cell"] = "rectangle"
    fillColor: str = "#f3f4f6"
    strokeColor: str = "#d1d5db"
    strokeWidth: float = 0.75  # pt
    borderRadius: float = 0.0  # mm


class LineElement(BaseElement):
    type: Literal["line"] = "line"
    strokeColor: str = "#374151"
    strokeWidth: float = 1.0  # pt
    strokeStyle: Literal["solid", "dashed", "dotted"] = "solid"


class BackgroundElement(BaseElement):
    type: Literal["background"] = "background"
    assetId: str
    isFlattened: bool = True
    description: str = ""


PageElement = Union[
    TextElement,
    ImageElement,
    ShapeElement,
    LineElement,
    BackgroundElement,
]


class PageMargins(BaseModel):
    top: float = 18.0
    right: float = 18.0
    bottom: float = 18.0
    left: float = 18.0


class PageHeaderFooter(BaseModel):
    enabled: bool = False
    text: str = ""
    align: Literal["right", "center", "left"] = "center"
    fontSize: float = 9.0
    color: str = "#6b7280"


class PageNumberConfig(BaseModel):
    enabled: bool = False
    format: Literal["persian", "latin", "page-of-total"] = "persian"
    position: Literal[
        "bottom-center",
        "bottom-right",
        "bottom-left",
        "top-center",
        "top-right",
        "top-left",
    ] = "bottom-center"
    startAt: int = 1
    fontSize: float = 9.5
    color: str = "#4b5563"


class PageModel(BaseModel):
    id: str
    index: int
    name: str
    preset: Literal["A4", "A5", "A3", "Letter", "Legal", "Custom"] = "A4"
    width: float = 210.0
    height: float = 297.0
    orientation: Literal["portrait", "landscape"] = "portrait"
    backgroundColor: str = "#ffffff"
    margins: PageMargins = Field(default_factory=PageMargins)
    bleed: float = 0.0
    safeArea: float = 5.0
    header: PageHeaderFooter = Field(default_factory=PageHeaderFooter)
    footer: PageHeaderFooter = Field(default_factory=PageHeaderFooter)
    pageNumber: PageNumberConfig = Field(default_factory=PageNumberConfig)
    sourcePreviewAssetId: Optional[str] = None
    elements: list[PageElement] = Field(default_factory=list)


class AssetRecord(BaseModel):
    id: str
    kind: Literal["image", "background", "source-preview", "font", "source-document"]
    filename: str
    mimeType: str
    sizeBytes: int = 0
    width: Optional[int] = None
    height: Optional[int] = None
    url: str = ""
    meta: dict[str, Any] = Field(default_factory=dict)


class FontRecord(BaseModel):
    id: str
    family: str
    weight: int = 400
    style: Literal["normal", "italic"] = "normal"
    filename: str
    format: str
    assetId: str = ""
    embeddingPermission: Literal[
        "installable", "editable", "preview-print", "restricted", "unknown"
    ] = "installable"
    licenseNote: str = ""
    supportsPersian: bool = False
    isSystem: bool = False
    isBundled: bool = False


class ImportWarning(BaseModel):
    code: str
    severity: Literal["info", "warning", "error"]
    messageFa: str
    messageEn: str
    pageIndex: Optional[int] = None
    details: Optional[str] = None


class ImportReport(BaseModel):
    sourceFilename: str
    sourceFormat: str
    engineUsed: str
    pageCount: int
    textBlockCount: int
    imageCount: int
    shapeCount: int
    tableCount: int = 0
    backgroundLayerCount: int = 0
    ocrApplied: bool = False
    ocrLowConfidenceCount: int = 0
    detectedFonts: list[str] = Field(default_factory=list)
    missingFonts: list[str] = Field(default_factory=list)
    qualityScore: int = 100
    qualityLabel: Literal["excellent", "good", "partial", "scanned-fallback"] = "excellent"
    warnings: list[ImportWarning] = Field(default_factory=list)


class SourceFileInfo(BaseModel):
    filename: str
    mimeType: str
    sizeBytes: int
    sha256: str
    assetId: str


class ProjectDocument(BaseModel):
    id: str
    version: str = "1.0.0"
    name: str
    description: str = ""
    createdAt: str
    updatedAt: str
    defaultLanguage: Literal["fa", "en"] = "fa"
    sourceFile: Optional[SourceFileInfo] = None
    importReport: Optional[ImportReport] = None
    pages: list[PageModel] = Field(default_factory=list)
    assets: dict[str, AssetRecord] = Field(default_factory=dict)
    fonts: list[FontRecord] = Field(default_factory=list)
    thumbnailAssetId: Optional[str] = None


class ExportPdfOptions(BaseModel):
    quality: Literal["standard", "high", "print"] = "high"
    pageSelection: Literal["all", "current", "custom"] = "all"
    currentPageIndex: int = 0
    customRange: str = ""
    pdfA: bool = False
    includeCropMarks: bool = False
    includeBleed: bool = False
    embedFonts: bool = True


class ExportPdfRequest(BaseModel):
    project: ProjectDocument
    options: ExportPdfOptions = Field(default_factory=ExportPdfOptions)
    inlineAssets: dict[str, str] = Field(default_factory=dict)
