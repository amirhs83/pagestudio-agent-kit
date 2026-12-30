import type {
  FontRecord,
  ImageElement,
  LanguageCode,
  LineElement,
  PageModel,
  PaperPreset,
  ProjectDocument,
  ShapeElement,
  TextElement,
  ValidationIssue,
} from '../types/document';

export const MM_TO_PX = 96 / 25.4; // 3.7795275591 px per mm at 96 DPI
export const PX_TO_MM = 25.4 / 96;
export const PT_TO_PX = 96 / 72;

export const PAPER_SIZES_MM: Record<Exclude<PaperPreset, 'Custom'>, { width: number; height: number }> = {
  A4: { width: 210, height: 297 },
  A5: { width: 148, height: 210 },
  A3: { width: 297, height: 420 },
  Letter: { width: 215.9, height: 279.4 },
  Legal: { width: 215.9, height: 355.6 },
};

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function toPersianDigits(input: string | number): string {
  return String(input).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)]);
}

export function formatNumberForLang(num: number | string, lang: LanguageCode): string {
  return lang === 'fa' ? toPersianDigits(num) : String(num);
}

export function uid(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}-${rand}`;
}

export function createBlankPage(
  index: number,
  preset: PaperPreset = 'A4',
  orientation: 'portrait' | 'landscape' = 'portrait',
  lang: LanguageCode = 'fa'
): PageModel {
  const base = preset === 'Custom' ? PAPER_SIZES_MM.A4 : PAPER_SIZES_MM[preset];
  const width = orientation === 'landscape' ? base.height : base.width;
  const height = orientation === 'landscape' ? base.width : base.height;
  return {
    id: uid('page'),
    index,
    name: lang === 'fa' ? `صفحه ${toPersianDigits(index + 1)}` : `Page ${index + 1}`,
    preset,
    width,
    height,
    orientation,
    backgroundColor: '#ffffff',
    margins: { top: 18, right: 18, bottom: 18, left: 18 },
    bleed: 0,
    safeArea: 5,
    header: { enabled: false, text: '', align: 'center', fontSize: 9, color: '#64748b' },
    footer: { enabled: false, text: '', align: 'center', fontSize: 9, color: '#64748b' },
    pageNumber: {
      enabled: true,
      format: lang === 'fa' ? 'persian' : 'latin',
      position: 'bottom-center',
      startAt: 1,
      fontSize: 9.5,
      color: '#475569',
    },
    sourcePreviewAssetId: null,
    elements: [],
  };
}

export function createBlankProject(
  name: string,
  preset: PaperPreset = 'A4',
  lang: LanguageCode = 'fa'
): ProjectDocument {
  const now = new Date().toISOString();
  const firstPage = createBlankPage(0, preset, 'portrait', lang);
  const titleEl = createTextElement(firstPage.id, {
    x: 22,
    y: 26,
    width: firstPage.width - 44,
    height: 18,
    content: lang === 'fa' ? 'عنوان سند جدید' : 'New Document Title',
    fontSize: 20,
    fontWeight: 700,
    direction: lang === 'fa' ? 'rtl' : 'ltr',
    textAlign: lang === 'fa' ? 'right' : 'left',
  });
  const bodyEl = createTextElement(firstPage.id, {
    x: 22,
    y: 48,
    width: firstPage.width - 44,
    height: 36,
    content:
      lang === 'fa'
        ? 'برای ویرایش مستقیم متن روی این کادر دوبار کلیک کنید. می‌توانید تصاویر، جداول و اشکال دلخواه را به صفحه اضافه کرده و خروجی PDF حرفه‌ای تهیه کنید.'
        : 'Double-click this box to edit text directly on the canvas. Add images, shapes, and pages, then export a print-ready PDF.',
    fontSize: 11.5,
    fontWeight: 400,
    direction: lang === 'fa' ? 'rtl' : 'ltr',
    textAlign: lang === 'fa' ? 'right' : 'left',
  });
  firstPage.elements = [titleEl, bodyEl];

  return {
    id: uid('proj'),
    version: '1.0.0',
    name,
    description: '',
    createdAt: now,
    updatedAt: now,
    defaultLanguage: lang,
    sourceFile: null,
    importReport: null,
    pages: [firstPage],
    assets: {},
    fonts: [
      {
        id: 'bundled-vazirmatn',
        family: 'Vazirmatn',
        weight: 400,
        style: 'normal',
        filename: 'vazirmatn-arabic-400-normal.woff2',
        format: 'woff2',
        assetId: '',
        embeddingPermission: 'installable',
        licenseNote: 'SIL Open Font License 1.1',
        supportsPersian: true,
        isSystem: false,
        isBundled: true,
      },
      {
        id: 'bundled-inter',
        family: 'Inter',
        weight: 400,
        style: 'normal',
        filename: 'inter-latin-400-normal.woff2',
        format: 'woff2',
        assetId: '',
        embeddingPermission: 'installable',
        licenseNote: 'SIL Open Font License 1.1',
        supportsPersian: false,
        isSystem: false,
        isBundled: true,
      },
    ],
    thumbnailAssetId: null,
  };
}

export function createTextElement(
  pageId: string,
  opts: Partial<{
    x: number;
    y: number;
    width: number;
    height: number;
    content: string;
    fontSize: number;
    fontWeight: number;
    direction: 'rtl' | 'ltr' | 'auto';
    textAlign: 'right' | 'center' | 'left' | 'justify';
    zIndex: number;
    name: string;
  }> = {}
): TextElement {
  const dir = opts.direction ?? 'rtl';
  return {
    id: uid('el'),
    pageId,
    type: 'text',
    name: opts.name ?? (dir === 'rtl' ? 'کادر متن' : 'Text Box'),
    x: opts.x ?? 25,
    y: opts.y ?? 30,
    width: opts.width ?? 120,
    height: opts.height ?? 24,
    rotation: 0,
    zIndex: opts.zIndex ?? 50,
    visible: true,
    locked: false,
    opacity: 1,
    content: opts.content ?? (dir === 'rtl' ? 'متن جدید خود را اینجا بنویسید' : 'Type your text here'),
    overflowDetected: false,
    hyperlink: null,
    style: {
      fontFamily: dir === 'rtl' ? 'Vazirmatn' : 'Inter',
      fontSize: opts.fontSize ?? 12,
      fontWeight: opts.fontWeight ?? 400,
      fontStyle: 'normal',
      textDecoration: 'none',
      color: '#111827',
      backgroundColor: 'transparent',
      lineHeight: 1.55,
      letterSpacing: 0,
      wordSpacing: 0,
      paragraphSpacing: 4,
      textAlign: opts.textAlign ?? (dir === 'rtl' ? 'right' : 'left'),
      direction: dir,
      verticalAlign: 'top',
      textIndent: 0,
      paddingTop: 1,
      paddingRight: 1.5,
      paddingBottom: 1,
      paddingLeft: 1.5,
    },
    sourceMeta: { origin: 'user' },
  };
}

export function createShapeElement(
  pageId: string,
  shapeKind: 'rectangle' | 'rounded-rect' | 'ellipse',
  opts: Partial<{ x: number; y: number; width: number; height: number; zIndex: number }> = {}
): ShapeElement {
  return {
    id: uid('el'),
    pageId,
    type: 'shape',
    shapeKind,
    name: shapeKind === 'ellipse' ? 'دایره / بیضی' : 'مستطیل',
    x: opts.x ?? 35,
    y: opts.y ?? 45,
    width: opts.width ?? 55,
    height: opts.height ?? 35,
    rotation: 0,
    zIndex: opts.zIndex ?? 30,
    visible: true,
    locked: false,
    opacity: 1,
    fillColor: '#f1f5f9',
    strokeColor: '#94a3b8',
    strokeWidth: 1,
    borderRadius: shapeKind === 'rounded-rect' ? 3 : 0,
    sourceMeta: { origin: 'user' },
  };
}

export function createLineElement(
  pageId: string,
  opts: Partial<{ x: number; y: number; width: number; zIndex: number }> = {}
): LineElement {
  return {
    id: uid('el'),
    pageId,
    type: 'line',
    name: 'خط راهنما / جداکننده',
    x: opts.x ?? 25,
    y: opts.y ?? 60,
    width: opts.width ?? 160,
    height: 1.5,
    rotation: 0,
    zIndex: opts.zIndex ?? 35,
    visible: true,
    locked: false,
    opacity: 1,
    strokeColor: '#334155',
    strokeWidth: 1.2,
    strokeStyle: 'solid',
    sourceMeta: { origin: 'user' },
  };
}

export function createImageElement(
  pageId: string,
  assetId: string,
  naturalWidth: number,
  naturalHeight: number,
  opts: Partial<{
    x: number;
    y: number;
    width: number;
    height: number;
    zIndex: number;
    name: string;
    type: 'image' | 'image-region';
  }> = {}
): ImageElement {
  const ratio = naturalHeight > 0 && naturalWidth > 0 ? naturalHeight / naturalWidth : 0.75;
  const w = opts.width ?? 80;
  const h = opts.height ?? Math.round(w * ratio * 100) / 100;
  return {
    id: uid('el'),
    pageId,
    type: opts.type ?? 'image',
    name: opts.name ?? 'تصویر',
    x: opts.x ?? 35,
    y: opts.y ?? 40,
    width: w,
    height: h,
    rotation: 0,
    zIndex: opts.zIndex ?? 40,
    visible: true,
    locked: false,
    opacity: 1,
    assetId,
    originalAssetId: assetId,
    fit: 'contain',
    crop: { top: 0, right: 0, bottom: 0, left: 0 },
    flipX: false,
    flipY: false,
    lockAspectRatio: true,
    naturalWidth,
    naturalHeight,
    borderRadius: 0,
    strokeColor: null,
    strokeWidth: 0,
    sourceMeta: { origin: 'user' },
  };
}

export function computeImageDpi(el: ImageElement): number | null {
  if (!el.naturalWidth || !el.width || el.width <= 0) return null;
  const visW = Math.max(0.1, 1 - (el.crop.left + el.crop.right));
  const effPixelsW = el.naturalWidth * visW;
  return Math.round(effPixelsW / (el.width / 25.4));
}

export function computeValidationIssues(project: ProjectDocument | null): ValidationIssue[] {
  if (!project) return [];
  const issues: ValidationIssue[] = [];

  for (const font of project.fonts) {
    if (font.embeddingPermission === 'restricted') {
      issues.push({
        id: `font-restricted-${font.id}`,
        severity: 'warning',
        pageIndex: 0,
        code: 'RESTRICTED_FONT',
        messageFa: `فونت «${font.family}» دارای محدودیت مجوز جاسازی (Restricted) است و ممکن است در خروجی PDF جاسازی نشود.`,
        messageEn: `Font "${font.family}" has restricted embedding permissions and will not be embedded in exported PDFs.`,
      });
    }
  }

  project.pages.forEach((page, pIdx) => {
    page.elements.forEach((el) => {
      if (!el.visible) return;
      if (el.type === 'text') {
        if (el.overflowDetected) {
          issues.push({
            id: `overflow-${el.id}`,
            severity: 'error',
            pageIndex: pIdx,
            elementId: el.id,
            code: 'TEXT_OVERFLOW',
            messageFa: `صفحه ${toPersianDigits(pIdx + 1)}: سرریز متن در «${el.name}»`,
            messageEn: `Page ${pIdx + 1}: Text overflow in "${el.name}"`,
          });
        }
        if (el.sourceMeta?.origin === 'ocr' && el.sourceMeta.needsReview) {
          issues.push({
            id: `ocr-${el.id}`,
            severity: 'warning',
            pageIndex: pIdx,
            elementId: el.id,
            code: 'OCR_REVIEW',
            messageFa: `صفحه ${toPersianDigits(pIdx + 1)}: متن OCR «${el.name}» نیاز به بازبینی دستی دارد (${el.sourceMeta.ocrConfidence ?? '?'}٪)`,
            messageEn: `Page ${pIdx + 1}: OCR block "${el.name}" needs manual review (${el.sourceMeta.ocrConfidence ?? '?'}%)`,
          });
        }
        if (el.sourceMeta?.missingFont) {
          issues.push({
            id: `font-${el.id}`,
            severity: 'info',
            pageIndex: pIdx,
            elementId: el.id,
            code: 'MISSING_FONT',
            messageFa: `صفحه ${toPersianDigits(pIdx + 1)}: فونت اصلی «${el.sourceMeta.originalFont}» جایگزین شده است`,
            messageEn: `Page ${pIdx + 1}: Original font "${el.sourceMeta.originalFont}" substituted`,
          });
        }
      }
      if (el.type === 'image' || el.type === 'image-region') {
        const dpi = computeImageDpi(el);
        if (dpi !== null && dpi < 140) {
          issues.push({
            id: `lowdpi-${el.id}`,
            severity: 'warning',
            pageIndex: pIdx,
            elementId: el.id,
            code: 'LOW_DPI',
            messageFa: `صفحه ${toPersianDigits(pIdx + 1)}: وضوح تصویر «${el.name}» پایین است (${toPersianDigits(dpi)} DPI)`,
            messageEn: `Page ${pIdx + 1}: Image "${el.name}" has low print resolution (${dpi} DPI)`,
          });
        } else if (dpi !== null && dpi > 500) {
          issues.push({
            id: `highdpi-${el.id}`,
            severity: 'info',
            pageIndex: pIdx,
            elementId: el.id,
            code: 'HIGH_DPI',
            messageFa: `صفحه ${toPersianDigits(pIdx + 1)}: وضوح تصویر «${el.name}» بیش از حد چاپ است (${toPersianDigits(dpi)} DPI)`,
            messageEn: `Page ${pIdx + 1}: Image "${el.name}" exceeds recommended print resolution (${dpi} DPI)`,
          });
        }
      }
    });
  });

  return issues;
}

const loadedFontIds = new Set<string>();

export async function registerProjectFontsInBrowser(
  project: ProjectDocument
): Promise<void> {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined') return;
  for (const f of project.fonts) {
    if (f.isBundled || f.isSystem || !f.assetId || loadedFontIds.has(f.id)) continue;
    const asset = project.assets[f.assetId];
    if (!asset?.url) continue;
    try {
      const face = new FontFace(f.family, `url(${asset.url})`, {
        weight: String(f.weight || 400),
        style: f.style || 'normal',
      });
      const loaded = await face.load();
      document.fonts.add(loaded);
      loadedFontIds.add(f.id);
    } catch {
      /* ignore individual font load errors */
    }
  }
}

export function getAvailableFontFamilies(
  projectFonts: FontRecord[],
  systemFonts: Array<{ family: string; supportsPersian: boolean }> = []
): Array<{ family: string; supportsPersian: boolean; source: 'bundled' | 'uploaded' | 'system' }> {
  const seen = new Map<
    string,
    { family: string; supportsPersian: boolean; source: 'bundled' | 'uploaded' | 'system' }
  >();
  seen.set('Vazirmatn', { family: 'Vazirmatn', supportsPersian: true, source: 'bundled' });
  seen.set('Inter', { family: 'Inter', supportsPersian: false, source: 'bundled' });

  for (const f of projectFonts) {
    if (!seen.has(f.family)) {
      seen.set(f.family, {
        family: f.family,
        supportsPersian: f.supportsPersian,
        source: f.isBundled ? 'bundled' : 'uploaded',
      });
    }
  }

  for (const sf of systemFonts) {
    if (!seen.has(sf.family)) {
      seen.set(sf.family, {
        family: sf.family,
        supportsPersian: sf.supportsPersian,
        source: 'system',
      });
    }
  }

  for (const fallback of [
    { family: 'Tahoma', supportsPersian: true },
    { family: 'Arial', supportsPersian: true },
    { family: 'Segoe UI', supportsPersian: true },
    { family: 'Times New Roman', supportsPersian: true },
    { family: 'Georgia', supportsPersian: false },
  ]) {
    if (!seen.has(fallback.family)) {
      seen.set(fallback.family, { ...fallback, source: 'system' });
    }
  }

  return Array.from(seen.values());
}
