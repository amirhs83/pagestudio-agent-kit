export type LanguageCode = 'fa' | 'en';
export type ThemeMode = 'light' | 'dark';

export type PaperPreset = 'A4' | 'A5' | 'A3' | 'Letter' | 'Legal' | 'Custom';
export type PageOrientation = 'portrait' | 'landscape';

export interface SourceElementMeta {
  origin:
    | 'pdf-text'
    | 'pdf-image'
    | 'pdf-vector'
    | 'pdf-background'
    | 'pdf-table'
    | 'docx-text'
    | 'docx-image'
    | 'docx-table'
    | 'image-import'
    | 'txt-import'
    | 'ocr'
    | 'scanned-fixed'
    | 'user';
  ocrConfidence?: number | null;
  needsReview?: boolean;
  originalFont?: string | null;
  missingFont?: boolean;
  isFlattened?: boolean;
  note?: string | null;
  tableMeta?: Record<string, unknown> | null;
}

export interface TextStyle {
  fontFamily: string;
  fontSize: number; // pt
  fontWeight: number;
  fontStyle: 'normal' | 'italic';
  textDecoration: 'none' | 'underline' | 'line-through' | 'underline line-through';
  color: string;
  backgroundColor: string;
  lineHeight: number;
  letterSpacing: number; // pt
  wordSpacing: number; // pt
  paragraphSpacing: number; // pt
  textAlign: 'right' | 'center' | 'left' | 'justify';
  direction: 'rtl' | 'ltr' | 'auto';
  verticalAlign: 'top' | 'middle' | 'bottom';
  textIndent: number; // mm
  paddingTop: number; // mm
  paddingRight: number; // mm
  paddingBottom: number; // mm
  paddingLeft: number; // mm
}

export interface CropBox {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface BaseElement {
  id: string;
  pageId: string;
  name: string;
  x: number; // mm
  y: number; // mm
  width: number; // mm
  height: number; // mm
  rotation: number; // deg
  zIndex: number;
  visible: boolean;
  locked: boolean;
  opacity: number;
  groupId?: string | null;
  sourceMeta?: SourceElementMeta | null;
}

export interface TextElement extends BaseElement {
  type: 'text';
  content: string;
  richHtml?: string | null;
  style: TextStyle;
  overflowDetected?: boolean;
  hyperlink?: string | null;
}

export interface ImageElement extends BaseElement {
  type: 'image' | 'image-region';
  assetId: string;
  originalAssetId?: string | null;
  fit: 'contain' | 'cover' | 'fill';
  crop: CropBox;
  flipX: boolean;
  flipY: boolean;
  lockAspectRatio: boolean;
  naturalWidth: number;
  naturalHeight: number;
  borderRadius: number;
  strokeColor?: string | null;
  strokeWidth: number;
}

export interface ShapeElement extends BaseElement {
  type: 'shape';
  shapeKind: 'rectangle' | 'rounded-rect' | 'ellipse' | 'table-cell';
  fillColor: string;
  strokeColor: string;
  strokeWidth: number; // pt
  borderRadius: number; // mm
}

export interface LineElement extends BaseElement {
  type: 'line';
  strokeColor: string;
  strokeWidth: number; // pt
  strokeStyle: 'solid' | 'dashed' | 'dotted';
}

export interface BackgroundElement extends BaseElement {
  type: 'background';
  assetId: string;
  isFlattened: boolean;
  description: string;
}

export type PageElement =
  | TextElement
  | ImageElement
  | ShapeElement
  | LineElement
  | BackgroundElement;

export interface PageMargins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PageHeaderFooter {
  enabled: boolean;
  text: string;
  align: 'right' | 'center' | 'left';
  fontSize: number;
  color: string;
}

export interface PageNumberConfig {
  enabled: boolean;
  format: 'persian' | 'latin' | 'page-of-total';
  position:
    | 'bottom-center'
    | 'bottom-right'
    | 'bottom-left'
    | 'top-center'
    | 'top-right'
    | 'top-left';
  startAt: number;
  fontSize: number;
  color: string;
}

export interface PageModel {
  id: string;
  index: number;
  name: string;
  preset: PaperPreset;
  width: number; // mm
  height: number; // mm
  orientation: PageOrientation;
  backgroundColor: string;
  margins: PageMargins;
  bleed: number;
  safeArea: number;
  header: PageHeaderFooter;
  footer: PageHeaderFooter;
  pageNumber: PageNumberConfig;
  sourcePreviewAssetId?: string | null;
  elements: PageElement[];
}

export interface AssetRecord {
  id: string;
  kind: 'image' | 'background' | 'source-preview' | 'font' | 'source-document';
  filename: string;
  mimeType: string;
  sizeBytes: number;
  width?: number | null;
  height?: number | null;
  url: string;
  meta?: Record<string, unknown>;
}

export interface FontRecord {
  id: string;
  family: string;
  weight: number;
  style: 'normal' | 'italic';
  filename: string;
  format: string;
  assetId: string;
  embeddingPermission: 'installable' | 'editable' | 'preview-print' | 'restricted' | 'unknown';
  licenseNote: string;
  supportsPersian: boolean;
  isSystem: boolean;
  isBundled: boolean;
}

export interface ImportWarning {
  code: string;
  severity: 'info' | 'warning' | 'error';
  messageFa: string;
  messageEn: string;
  pageIndex?: number | null;
  details?: string | null;
}

export interface ImportReport {
  sourceFilename: string;
  sourceFormat: string;
  engineUsed: string;
  pageCount: number;
  textBlockCount: number;
  imageCount: number;
  shapeCount: number;
  tableCount: number;
  backgroundLayerCount: number;
  ocrApplied: boolean;
  ocrLowConfidenceCount: number;
  detectedFonts: string[];
  missingFonts: string[];
  qualityScore: number;
  qualityLabel: 'excellent' | 'good' | 'partial' | 'scanned-fallback';
  warnings: ImportWarning[];
}

export interface SourceFileInfo {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  assetId: string;
}

export interface ProjectDocument {
  id: string;
  version: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  defaultLanguage: LanguageCode;
  sourceFile?: SourceFileInfo | null;
  importReport?: ImportReport | null;
  pages: PageModel[];
  assets: Record<string, AssetRecord>;
  fonts: FontRecord[];
  thumbnailAssetId?: string | null;
}

export interface ProjectSummary {
  id: string;
  name: string;
  description: string;
  pageCount: number;
  updatedAt: string;
  createdAt: string;
  sourceFilename?: string | null;
  thumbnailUrl?: string | null;
  defaultLanguage: LanguageCode;
  source?: 'backend' | 'indexeddb' | 'both';
}

export interface ExportPdfOptions {
  quality: 'standard' | 'high' | 'print';
  pageSelection: 'all' | 'current' | 'custom';
  currentPageIndex: number;
  customRange: string;
  pdfA: boolean;
  includeCropMarks: boolean;
  includeBleed: boolean;
  embedFonts: boolean;
}

export interface ExportValidationReport {
  valid: boolean;
  pageCount: number;
  expectedPageCount: number;
  dimensionsValid: boolean;
  totalTextChars: number;
  hasSelectableText: boolean;
  embeddedFonts: string[];
  totalImages: number;
  totalLinks: number;
  sizeBytes: number;
  skippedRestrictedFonts?: string[];
  pdfA?: boolean;
  pages: Array<{
    pageIndex: number;
    widthMm: number;
    heightMm: number;
    expectedWidthMm?: number;
    expectedHeightMm?: number;
    dimensionsMatch: boolean;
    textLength: number;
    imageCount: number;
    linkCount: number;
  }>;
}

export interface EnvironmentCapabilities {
  os: string;
  pythonVersion: string;
  engines: {
    pymupdf: boolean;
    pypdf: boolean;
    pythonDocx: boolean;
    pillow: boolean;
    opencv: boolean;
    fontTools: boolean;
    playwright: boolean;
    chromium: boolean;
    chromiumPath?: string | null;
    msWord: boolean;
    libreOffice: boolean;
    libreOfficePath?: string | null;
    tesseract: boolean;
    tesseractPath?: string | null;
    tesseractLanguages: string[];
    tesseractPersian: boolean;
  };
  docxStrategy: string;
  pdfExportStrategy: string;
  systemFonts: Array<{ family: string; path: string; supportsPersian: boolean }>;
  bundledFonts?: FontRecord[];
  externalAiUsed: boolean;
  offlineReady: boolean;
}

export interface ValidationIssue {
  id: string;
  severity: 'warning' | 'error' | 'info';
  pageIndex: number;
  elementId?: string;
  code:
    | 'TEXT_OVERFLOW'
    | 'OCR_REVIEW'
    | 'MISSING_FONT'
    | 'LOW_DPI'
    | 'HIGH_DPI'
    | 'RESTRICTED_FONT'
    | 'OUTSIDE_SAFE_AREA';
  messageFa: string;
  messageEn: string;
}

export type EditorTool =
  | 'select'
  | 'pan'
  | 'text'
  | 'image'
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'region-extract';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'offline-saved' | 'error';
