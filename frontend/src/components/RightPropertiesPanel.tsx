import React, { useRef, useState } from 'react';
import {
  AlignCenter,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  AlertTriangle,
  Bold,
  CheckCircle2,
  Crop,
  FlipHorizontal2,
  FlipVertical2,
  Italic,
  Lock,
  RotateCcw,
  Strikethrough,
  Underline,
  Unlock,
  Upload,
} from 'lucide-react';
import { getTranslations } from '../i18n/translations';
import { uploadProjectAsset, uploadProjectFont } from '../services/api';
import { useEditorStore } from '../store/editorStore';
import type {
  BackgroundElement,
  ImageElement,
  LineElement,
  PageElement,
  PageModel,
  PaperPreset,
  ShapeElement,
  TextElement,
  TextStyle,
} from '../types/document';
import {
  PAPER_SIZES_MM,
  computeImageDpi,
  formatNumberForLang,
  getAvailableFontFamilies,
} from '../utils/documentHelpers';

export const RightPropertiesPanel: React.FC = () => {
  const {
    lang,
    project,
    capabilities,
    activePageIndex,
    selectedElementIds,
    updatePage,
    updateElement,
    alignSelectedElements,
    distributeSelectedElements,
    groupSelectedElements,
    ungroupSelectedElements,
    duplicateSelectedElements,
    deleteSelectedElements,
    registerAsset,
    registerFont,
    setTool,
  } = useEditorStore();
  const t = getTranslations(lang);
  const replaceImgInputRef = useRef<HTMLInputElement>(null);
  const uploadFontInputRef = useRef<HTMLInputElement>(null);
  const [fontUploadStatus, setFontUploadStatus] = useState<string | null>(null);
  const [replacingImg, setReplacingImg] = useState(false);

  if (!project) return null;
  const page: PageModel | undefined = project.pages[activePageIndex];
  if (!page) return null;

  const selectedEls = page.elements.filter((e) => selectedElementIds.includes(e.id));
  const singleEl: PageElement | null = selectedEls.length === 1 ? selectedEls[0] : null;
  const availableFonts = getAvailableFontFamilies(
    project.fonts,
    capabilities?.systemFonts || []
  );

  const handleFontUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFontUploadStatus(null);
    try {
      const res = await uploadProjectFont(project.id, file);
      registerFont(res.font, res.asset);
      if (singleEl && singleEl.type === 'text') {
        updateElement(singleEl.id, {
          style: { ...singleEl.style, fontFamily: res.font.family },
        } as Partial<TextElement>);
      }
      setFontUploadStatus(
        lang === 'fa'
          ? `فونت «${res.font.family}» اضافه شد (${res.font.embeddingPermission})`
          : `Font "${res.font.family}" added (${res.font.embeddingPermission})`
      );
    } catch (err) {
      setFontUploadStatus(err instanceof Error ? err.message : 'Font upload failed');
    } finally {
      e.target.value = '';
    }
  };

  const handleReplaceImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !singleEl || (singleEl.type !== 'image' && singleEl.type !== 'image-region'))
      return;
    setReplacingImg(true);
    try {
      const asset = await uploadProjectAsset(project.id, file, 'image');
      registerAsset(asset);
      updateElement(singleEl.id, {
        originalAssetId: singleEl.originalAssetId || singleEl.assetId,
        assetId: asset.id,
        naturalWidth: asset.width || singleEl.naturalWidth,
        naturalHeight: asset.height || singleEl.naturalHeight,
        crop: { top: 0, right: 0, bottom: 0, left: 0 },
      } as Partial<ImageElement>);
    } finally {
      setReplacingImg(false);
      e.target.value = '';
    }
  };

  return (
    <aside className="w-72 xl:w-80 border-s border-[var(--ps-border)] bg-[var(--ps-surface)] flex flex-col shrink-0 overflow-hidden select-none">
      <input
        ref={uploadFontInputRef}
        type="file"
        accept=".ttf,.otf,.woff,.woff2"
        onChange={handleFontUpload}
        className="hidden"
      />
      <input
        ref={replaceImgInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={handleReplaceImage}
        className="hidden"
      />

      <div className="h-10 px-3.5 border-b border-[var(--ps-border)] flex items-center justify-between shrink-0">
        <h2 className="text-xs font-semibold truncate">
          {selectedEls.length === 0
            ? t.properties.pageProperties
            : selectedEls.length > 1
            ? `${t.properties.multiSelection} (${formatNumberForLang(selectedEls.length, lang)})`
            : singleEl?.type === 'text'
            ? t.properties.textProperties
            : singleEl?.type === 'image' || singleEl?.type === 'image-region'
            ? t.properties.imageProperties
            : singleEl?.type === 'shape'
            ? t.properties.shapeProperties
            : singleEl?.type === 'line'
            ? t.properties.lineProperties
            : t.properties.backgroundProperties}
        </h2>
        {singleEl && (
          <button
            onClick={() => updateElement(singleEl.id, { locked: !singleEl.locked })}
            title={singleEl.locked ? t.sidebar.unlock : t.sidebar.lock}
            className="p-1 rounded hover:bg-[var(--ps-surface-subtle)] text-[var(--ps-text-muted)] cursor-pointer"
          >
            {singleEl.locked ? <Lock className="w-3.5 h-3.5 text-amber-500" /> : <Unlock className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-4 text-xs">
        {/* MULTI SELECTION */}
        {selectedEls.length > 1 && (
          <div className="space-y-4">
            <Section title={t.properties.alignment}>
              <AlignmentGrid
                onAlign={alignSelectedElements}
                onDistribute={distributeSelectedElements}
                canDistribute={selectedEls.length >= 3}
                t={t}
              />
            </Section>
            <div className="grid grid-cols-2 gap-2">
              <ActionBtn onClick={groupSelectedElements}>{t.sidebar.group}</ActionBtn>
              <ActionBtn onClick={ungroupSelectedElements}>{t.sidebar.ungroup}</ActionBtn>
              <ActionBtn onClick={duplicateSelectedElements}>{t.dashboard.duplicate}</ActionBtn>
              <ActionBtn onClick={deleteSelectedElements} danger>
                {t.dashboard.delete}
              </ActionBtn>
            </div>
          </div>
        )}

        {/* PAGE PROPERTIES (when nothing is selected) */}
        {selectedEls.length === 0 && (
          <div className="space-y-4">
            <Section title={t.properties.paperSize}>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={page.preset}
                  onChange={(e) => {
                    const preset = e.target.value as PaperPreset;
                    if (preset === 'Custom') {
                      updatePage(activePageIndex, { preset: 'Custom' });
                    } else {
                      const dims = PAPER_SIZES_MM[preset];
                      const isLand = page.orientation === 'landscape';
                      updatePage(activePageIndex, {
                        preset,
                        width: isLand ? dims.height : dims.width,
                        height: isLand ? dims.width : dims.height,
                      });
                    }
                  }}
                  className="h-8 px-2 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs"
                >
                  <option value="A4">A4 (210×297)</option>
                  <option value="A5">A5 (148×210)</option>
                  <option value="A3">A3 (297×420)</option>
                  <option value="Letter">Letter</option>
                  <option value="Legal">Legal</option>
                  <option value="Custom">Custom</option>
                </select>

                <div className="grid grid-cols-2 rounded-md border border-[var(--ps-border)] overflow-hidden">
                  <button
                    onClick={() => {
                      if (page.orientation === 'portrait') return;
                      updatePage(activePageIndex, {
                        orientation: 'portrait',
                        width: Math.min(page.width, page.height),
                        height: Math.max(page.width, page.height),
                      });
                    }}
                    className={`h-8 text-[11px] cursor-pointer ${
                      page.orientation === 'portrait'
                        ? 'bg-blue-600 text-white font-medium'
                        : 'hover:bg-[var(--ps-surface-subtle)]'
                    }`}
                  >
                    {t.properties.portrait}
                  </button>
                  <button
                    onClick={() => {
                      if (page.orientation === 'landscape') return;
                      updatePage(activePageIndex, {
                        orientation: 'landscape',
                        width: Math.max(page.width, page.height),
                        height: Math.min(page.width, page.height),
                      });
                    }}
                    className={`h-8 text-[11px] cursor-pointer ${
                      page.orientation === 'landscape'
                        ? 'bg-blue-600 text-white font-medium'
                        : 'hover:bg-[var(--ps-surface-subtle)]'
                    }`}
                  >
                    {t.properties.landscape}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <NumberField
                  label={t.properties.width}
                  value={page.width}
                  min={40}
                  max={1000}
                  onChange={(v) => updatePage(activePageIndex, { preset: 'Custom', width: v })}
                />
                <NumberField
                  label={t.properties.height}
                  value={page.height}
                  min={40}
                  max={1000}
                  onChange={(v) => updatePage(activePageIndex, { preset: 'Custom', height: v })}
                />
              </div>

              <div className="flex items-center justify-between">
                <span className="text-[var(--ps-text-muted)]">{t.properties.backgroundColor}</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="color"
                    value={page.backgroundColor}
                    onChange={(e) =>
                      updatePage(activePageIndex, { backgroundColor: e.target.value })
                    }
                    className="w-7 h-7 rounded border border-[var(--ps-border)] cursor-pointer"
                  />
                  <span className="font-mono text-[11px]">{page.backgroundColor}</span>
                </div>
              </div>
            </Section>

            <Section title={t.properties.marginsMm}>
              <div className="grid grid-cols-2 gap-2">
                <NumberField
                  label={t.properties.alignTop}
                  value={page.margins.top}
                  min={0}
                  max={80}
                  onChange={(v) =>
                    updatePage(activePageIndex, { margins: { ...page.margins, top: v } })
                  }
                />
                <NumberField
                  label={t.properties.alignBottom}
                  value={page.margins.bottom}
                  min={0}
                  max={80}
                  onChange={(v) =>
                    updatePage(activePageIndex, { margins: { ...page.margins, bottom: v } })
                  }
                />
                <NumberField
                  label={t.properties.alignRight}
                  value={page.margins.right}
                  min={0}
                  max={80}
                  onChange={(v) =>
                    updatePage(activePageIndex, { margins: { ...page.margins, right: v } })
                  }
                />
                <NumberField
                  label={t.properties.alignLeft}
                  value={page.margins.left}
                  min={0}
                  max={80}
                  onChange={(v) =>
                    updatePage(activePageIndex, { margins: { ...page.margins, left: v } })
                  }
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <NumberField
                  label={t.properties.bleedMm}
                  value={page.bleed}
                  min={0}
                  max={20}
                  step={0.5}
                  onChange={(v) => updatePage(activePageIndex, { bleed: v })}
                />
                <NumberField
                  label={t.properties.safeAreaMm}
                  value={page.safeArea}
                  min={0}
                  max={30}
                  step={0.5}
                  onChange={(v) => updatePage(activePageIndex, { safeArea: v })}
                />
              </div>
            </Section>

            {/* Header / Footer / Page Numbering */}
            <Section title={t.properties.pageNumbering}>
              <label className="flex items-center justify-between cursor-pointer">
                <span>{t.properties.enabled}</span>
                <input
                  type="checkbox"
                  checked={page.pageNumber.enabled}
                  onChange={(e) =>
                    updatePage(activePageIndex, {
                      pageNumber: { ...page.pageNumber, enabled: e.target.checked },
                    })
                  }
                  className="accent-blue-600"
                />
              </label>
              {page.pageNumber.enabled && (
                <div className="space-y-2 pt-1">
                  <select
                    value={page.pageNumber.format}
                    onChange={(e) =>
                      updatePage(activePageIndex, {
                        pageNumber: {
                          ...page.pageNumber,
                          format: e.target.value as PageModel['pageNumber']['format'],
                        },
                      })
                    }
                    className="w-full h-8 px-2 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs"
                  >
                    <option value="persian">{t.properties.persianDigits}</option>
                    <option value="latin">{t.properties.latinDigits}</option>
                    <option value="page-of-total">{t.properties.pageOfTotal}</option>
                  </select>
                  <select
                    value={page.pageNumber.position}
                    onChange={(e) =>
                      updatePage(activePageIndex, {
                        pageNumber: {
                          ...page.pageNumber,
                          position: e.target.value as PageModel['pageNumber']['position'],
                        },
                      })
                    }
                    className="w-full h-8 px-2 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs"
                  >
                    <option value="bottom-center">Bottom Center</option>
                    <option value="bottom-right">Bottom Right</option>
                    <option value="bottom-left">Bottom Left</option>
                    <option value="top-center">Top Center</option>
                    <option value="top-right">Top Right</option>
                    <option value="top-left">Top Left</option>
                  </select>
                </div>
              )}
            </Section>

            <Section title={t.properties.header}>
              <label className="flex items-center justify-between cursor-pointer">
                <span>{t.properties.enabled}</span>
                <input
                  type="checkbox"
                  checked={page.header.enabled}
                  onChange={(e) =>
                    updatePage(activePageIndex, {
                      header: { ...page.header, enabled: e.target.checked },
                    })
                  }
                  className="accent-blue-600"
                />
              </label>
              {page.header.enabled && (
                <input
                  type="text"
                  value={page.header.text}
                  onChange={(e) =>
                    updatePage(activePageIndex, {
                      header: { ...page.header, text: e.target.value },
                    })
                  }
                  placeholder={t.properties.header}
                  className="w-full h-8 px-2 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs"
                />
              )}
            </Section>

            <Section title={t.properties.footer}>
              <label className="flex items-center justify-between cursor-pointer">
                <span>{t.properties.enabled}</span>
                <input
                  type="checkbox"
                  checked={page.footer.enabled}
                  onChange={(e) =>
                    updatePage(activePageIndex, {
                      footer: { ...page.footer, enabled: e.target.checked },
                    })
                  }
                  className="accent-blue-600"
                />
              </label>
              {page.footer.enabled && (
                <input
                  type="text"
                  value={page.footer.text}
                  onChange={(e) =>
                    updatePage(activePageIndex, {
                      footer: { ...page.footer, text: e.target.value },
                    })
                  }
                  placeholder={t.properties.footer}
                  className="w-full h-8 px-2 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs"
                />
              )}
            </Section>
          </div>
        )}

        {/* SINGLE ELEMENT GEOMETRY + TYPE SPECIFIC CONTROLS */}
        {singleEl && (
          <div className="space-y-4">
            {/* Geometry */}
            <Section title={t.properties.positionSize}>
              <div className="grid grid-cols-2 gap-2">
                <NumberField
                  label={t.properties.x}
                  value={singleEl.x}
                  step={0.5}
                  onChange={(v) => updateElement(singleEl.id, { x: v })}
                />
                <NumberField
                  label={t.properties.y}
                  value={singleEl.y}
                  step={0.5}
                  onChange={(v) => updateElement(singleEl.id, { y: v })}
                />
                <NumberField
                  label={t.properties.width}
                  value={singleEl.width}
                  min={2}
                  step={0.5}
                  onChange={(v) => updateElement(singleEl.id, { width: v })}
                />
                <NumberField
                  label={t.properties.height}
                  value={singleEl.height}
                  min={1}
                  step={0.5}
                  onChange={(v) => updateElement(singleEl.id, { height: v })}
                />
                <NumberField
                  label={t.properties.rotation}
                  value={singleEl.rotation}
                  min={-360}
                  max={360}
                  step={1}
                  onChange={(v) => updateElement(singleEl.id, { rotation: v })}
                />
                <NumberField
                  label={`${t.properties.opacity} (%)`}
                  value={Math.round(singleEl.opacity * 100)}
                  min={0}
                  max={100}
                  step={5}
                  onChange={(v) => updateElement(singleEl.id, { opacity: v / 100 })}
                />
              </div>
              <AlignmentGrid
                onAlign={alignSelectedElements}
                onDistribute={distributeSelectedElements}
                canDistribute={false}
                t={t}
              />
            </Section>

            {/* TEXT ELEMENT PROPERTIES */}
            {singleEl.type === 'text' && (
              <TextPropertiesSection
                el={singleEl}
                availableFonts={availableFonts}
                lang={lang}
                t={t}
                fontUploadStatus={fontUploadStatus}
                onUploadFont={() => uploadFontInputRef.current?.click()}
                onChange={(patch) => updateElement(singleEl.id, patch)}
                onStyleChange={(stylePatch) =>
                  updateElement(singleEl.id, {
                    style: { ...singleEl.style, ...stylePatch },
                  } as Partial<TextElement>)
                }
              />
            )}

            {/* IMAGE ELEMENT PROPERTIES */}
            {(singleEl.type === 'image' || singleEl.type === 'image-region') && (
              <ImagePropertiesSection
                el={singleEl}
                lang={lang}
                t={t}
                replacing={replacingImg}
                onReplace={() => replaceImgInputRef.current?.click()}
                onChange={(patch) => updateElement(singleEl.id, patch)}
              />
            )}

            {/* SHAPE ELEMENT PROPERTIES */}
            {singleEl.type === 'shape' && (
              <ShapePropertiesSection
                el={singleEl}
                t={t}
                onChange={(patch) => updateElement(singleEl.id, patch)}
              />
            )}

            {/* LINE ELEMENT PROPERTIES */}
            {singleEl.type === 'line' && (
              <LinePropertiesSection
                el={singleEl}
                t={t}
                onChange={(patch) => updateElement(singleEl.id, patch)}
              />
            )}

            {/* BACKGROUND LAYER PROPERTIES */}
            {singleEl.type === 'background' && (
              <BackgroundPropertiesSection
                el={singleEl}
                t={t}
                onActivateRegionTool={() => setTool('region-extract')}
              />
            )}
          </div>
        )}
      </div>
    </aside>
  );
};

/* -------------------------------------------------------------------------- */
/* Sub-Sections                                                               */
/* -------------------------------------------------------------------------- */

const TextPropertiesSection: React.FC<{
  el: TextElement;
  availableFonts: Array<{ family: string; supportsPersian: boolean; source: string }>;
  lang: 'fa' | 'en';
  t: ReturnType<typeof getTranslations>;
  fontUploadStatus: string | null;
  onUploadFont: () => void;
  onChange: (patch: Partial<TextElement>) => void;
  onStyleChange: (patch: Partial<TextStyle>) => void;
}> = ({ el, availableFonts, lang, t, fontUploadStatus, onUploadFont, onChange, onStyleChange }) => {
  const st = el.style;
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const insertZwnj = () => {
    const ta = textareaRef.current;
    if (!ta) {
      onChange({ content: el.content + '\u200c' });
      return;
    }
    const start = ta.selectionStart ?? el.content.length;
    const end = ta.selectionEnd ?? el.content.length;
    const next = el.content.slice(0, start) + '\u200c' + el.content.slice(end);
    onChange({ content: next });
    requestAnimationFrame(() => {
      ta.focus();
      ta.selectionStart = ta.selectionEnd = start + 1;
    });
  };

  const toggleUnderline = () => {
    const hasU = st.textDecoration.includes('underline');
    const hasS = st.textDecoration.includes('line-through');
    if (hasU) onStyleChange({ textDecoration: hasS ? 'line-through' : 'none' });
    else onStyleChange({ textDecoration: hasS ? 'underline line-through' : 'underline' });
  };

  const toggleStrike = () => {
    const hasU = st.textDecoration.includes('underline');
    const hasS = st.textDecoration.includes('line-through');
    if (hasS) onStyleChange({ textDecoration: hasU ? 'underline' : 'none' });
    else onStyleChange({ textDecoration: hasU ? 'underline line-through' : 'line-through' });
  };

  return (
    <>
      {/* Overflow Warning & Non-destructive remedies */}
      {el.overflowDetected && (
        <div className="rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 p-2.5 space-y-2 text-red-700 dark:text-red-200">
          <div className="flex items-center gap-1.5 font-semibold text-[11px]">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            {t.properties.overflowWarning}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => onChange({ height: Math.round((el.height + 12) * 100) / 100 })}
              className="px-2 py-1 rounded bg-red-600 hover:bg-red-700 text-white text-[10px] font-medium cursor-pointer"
            >
              {t.properties.autoExpandBox}
            </button>
            <button
              onClick={() =>
                onStyleChange({ fontSize: Math.max(6, Math.round((st.fontSize - 1) * 10) / 10) })
              }
              className="px-2 py-1 rounded border border-red-400 hover:bg-red-100 dark:hover:bg-red-900/50 text-[10px] font-medium cursor-pointer"
            >
              {t.properties.shrinkFontFit}
            </button>
          </div>
        </div>
      )}

      {/* OCR Confidence Notice */}
      {el.sourceMeta?.origin === 'ocr' && el.sourceMeta.needsReview && (
        <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-2.5 space-y-2 text-amber-800 dark:text-amber-200">
          <div className="text-[11px]">
            OCR ({el.sourceMeta.ocrConfidence ?? '?'}%) — {el.sourceMeta.note}
          </div>
          <button
            onClick={() =>
              onChange({
                sourceMeta: { ...el.sourceMeta!, needsReview: false },
              })
            }
            className="w-full py-1 rounded bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer"
          >
            <CheckCircle2 className="w-3 h-3" />
            {t.properties.ocrConfirm}
          </button>
        </div>
      )}

      {/* Missing original font notice */}
      {el.sourceMeta?.missingFont && el.sourceMeta.originalFont && (
        <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 p-2 text-[11px] text-blue-800 dark:text-blue-200">
          {t.properties.missingFontNotice}{' '}
          <span className="font-mono font-semibold">{el.sourceMeta.originalFont}</span>
        </div>
      )}

      {/* Direct Content Editor */}
      <Section title={t.properties.content}>
        <textarea
          ref={textareaRef}
          rows={4}
          dir={st.direction}
          value={el.content}
          onChange={(e) => onChange({ content: e.target.value, richHtml: null })}
          className="w-full p-2 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs leading-relaxed outline-none focus:border-blue-500 resize-y"
        />
        <button
          onClick={insertZwnj}
          className="w-full h-7 rounded border border-[var(--ps-border)] hover:bg-[var(--ps-surface-subtle)] text-[11px] font-medium cursor-pointer"
        >
          {t.properties.insertZwnj} (ZWNJ)
        </button>
      </Section>

      {/* Typography */}
      <Section title={t.properties.fontFamily}>
        <div className="space-y-2">
          <select
            value={st.fontFamily}
            onChange={(e) => onStyleChange({ fontFamily: e.target.value })}
            className="w-full h-8 px-2 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs"
          >
            {availableFonts.map((f) => (
              <option key={f.family} value={f.family}>
                {f.family} {f.supportsPersian ? '· FA' : ''}
              </option>
            ))}
          </select>

          <button
            onClick={onUploadFont}
            className="w-full h-7 px-2 rounded-md border border-dashed border-[var(--ps-border)] hover:border-blue-500 hover:bg-blue-50/40 dark:hover:bg-blue-950/30 text-[11px] flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3 h-3" />
            {t.properties.uploadFont}
          </button>
          {fontUploadStatus && (
            <p className="text-[10px] text-emerald-600 dark:text-emerald-400">{fontUploadStatus}</p>
          )}

          <div className="grid grid-cols-2 gap-2">
            <NumberField
              label={t.properties.fontSize}
              value={st.fontSize}
              min={5}
              max={144}
              step={0.5}
              onChange={(v) => onStyleChange({ fontSize: v })}
            />
            <label className="space-y-1">
              <span className="text-[10px] text-[var(--ps-text-muted)] block">
                {t.properties.fontWeight}
              </span>
              <select
                value={st.fontWeight}
                onChange={(e) => onStyleChange({ fontWeight: Number(e.target.value) })}
                className="w-full h-7 px-1.5 rounded border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs"
              >
                {[300, 400, 500, 600, 700, 800].map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Style Toggles */}
          <div className="grid grid-cols-4 gap-1">
            <StyleToggleBtn
              active={st.fontWeight >= 600}
              onClick={() => onStyleChange({ fontWeight: st.fontWeight >= 600 ? 400 : 700 })}
              icon={<Bold className="w-3.5 h-3.5" />}
            />
            <StyleToggleBtn
              active={st.fontStyle === 'italic'}
              onClick={() =>
                onStyleChange({ fontStyle: st.fontStyle === 'italic' ? 'normal' : 'italic' })
              }
              icon={<Italic className="w-3.5 h-3.5" />}
            />
            <StyleToggleBtn
              active={st.textDecoration.includes('underline')}
              onClick={toggleUnderline}
              icon={<Underline className="w-3.5 h-3.5" />}
            />
            <StyleToggleBtn
              active={st.textDecoration.includes('line-through')}
              onClick={toggleStrike}
              icon={<Strikethrough className="w-3.5 h-3.5" />}
            />
          </div>

          {/* Text Alignment & Direction */}
          <div className="grid grid-cols-4 gap-1">
            <StyleToggleBtn
              active={st.textAlign === 'right'}
              onClick={() => onStyleChange({ textAlign: 'right' })}
              icon={<AlignRight className="w-3.5 h-3.5" />}
            />
            <StyleToggleBtn
              active={st.textAlign === 'center'}
              onClick={() => onStyleChange({ textAlign: 'center' })}
              icon={<AlignCenter className="w-3.5 h-3.5" />}
            />
            <StyleToggleBtn
              active={st.textAlign === 'left'}
              onClick={() => onStyleChange({ textAlign: 'left' })}
              icon={<AlignLeft className="w-3.5 h-3.5" />}
            />
            <StyleToggleBtn
              active={st.textAlign === 'justify'}
              onClick={() => onStyleChange({ textAlign: 'justify' })}
              icon={<AlignJustify className="w-3.5 h-3.5" />}
            />
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => onStyleChange({ direction: 'rtl', textAlign: 'right' })}
              className={`h-7 rounded text-[11px] border cursor-pointer ${
                st.direction === 'rtl'
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'border-[var(--ps-border)] hover:bg-[var(--ps-surface-subtle)]'
              }`}
            >
              {t.properties.rtl}
            </button>
            <button
              onClick={() => onStyleChange({ direction: 'ltr', textAlign: 'left' })}
              className={`h-7 rounded text-[11px] border cursor-pointer ${
                st.direction === 'ltr'
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'border-[var(--ps-border)] hover:bg-[var(--ps-surface-subtle)]'
              }`}
            >
              {t.properties.ltr}
            </button>
          </div>

          {/* Colors */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <label className="space-y-1">
              <span className="text-[10px] text-[var(--ps-text-muted)] block">
                {t.properties.textColor}
              </span>
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  value={st.color}
                  onChange={(e) => onStyleChange({ color: e.target.value })}
                  className="w-7 h-7 rounded border border-[var(--ps-border)] cursor-pointer"
                />
                <span className="font-mono text-[10px]">{st.color}</span>
              </div>
            </label>

            <label className="space-y-1">
              <span className="text-[10px] text-[var(--ps-text-muted)] block">
                {t.properties.highlightColor}
              </span>
              <div className="flex items-center gap-1">
                <input
                  type="color"
                  value={st.backgroundColor === 'transparent' ? '#ffffff' : st.backgroundColor}
                  onChange={(e) => onStyleChange({ backgroundColor: e.target.value })}
                  className="w-7 h-7 rounded border border-[var(--ps-border)] cursor-pointer"
                />
                <button
                  onClick={() => onStyleChange({ backgroundColor: 'transparent' })}
                  className="text-[10px] px-1.5 py-1 rounded border border-[var(--ps-border)] hover:bg-[var(--ps-surface-subtle)] cursor-pointer"
                >
                  {lang === 'fa' ? 'شفاف' : 'None'}
                </button>
              </div>
            </label>
          </div>

          {/* Spacing */}
          <div className="grid grid-cols-2 gap-2">
            <NumberField
              label={t.properties.lineHeight}
              value={st.lineHeight}
              min={0.8}
              max={3.5}
              step={0.05}
              onChange={(v) => onStyleChange({ lineHeight: v })}
            />
            <NumberField
              label={t.properties.letterSpacing}
              value={st.letterSpacing}
              min={-3}
              max={20}
              step={0.2}
              onChange={(v) => onStyleChange({ letterSpacing: v })}
            />
            <NumberField
              label={t.properties.wordSpacing}
              value={st.wordSpacing}
              min={-3}
              max={20}
              step={0.5}
              onChange={(v) => onStyleChange({ wordSpacing: v })}
            />
            <NumberField
              label={t.properties.paragraphSpacing}
              value={st.paragraphSpacing}
              min={0}
              max={40}
              step={1}
              onChange={(v) => onStyleChange({ paragraphSpacing: v })}
            />
            <NumberField
              label={t.properties.textIndent}
              value={st.textIndent}
              min={0}
              max={40}
              step={1}
              onChange={(v) => onStyleChange({ textIndent: v })}
            />
            <label className="space-y-1">
              <span className="text-[10px] text-[var(--ps-text-muted)] block">
                {t.properties.verticalAlign}
              </span>
              <select
                value={st.verticalAlign}
                onChange={(e) =>
                  onStyleChange({ verticalAlign: e.target.value as TextStyle['verticalAlign'] })
                }
                className="w-full h-7 px-1.5 rounded border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs"
              >
                <option value="top">{t.properties.alignTop}</option>
                <option value="middle">{t.properties.alignMiddle}</option>
                <option value="bottom">{t.properties.alignBottom}</option>
              </select>
            </label>
          </div>

          {/* Box Padding */}
          <div className="space-y-1 pt-1">
            <span className="text-[10px] text-[var(--ps-text-muted)] block">
              {t.properties.padding}
            </span>
            <div className="grid grid-cols-4 gap-1">
              <NumberField
                label="T"
                value={st.paddingTop}
                min={0}
                max={25}
                step={0.5}
                onChange={(v) => onStyleChange({ paddingTop: v })}
              />
              <NumberField
                label="R"
                value={st.paddingRight}
                min={0}
                max={25}
                step={0.5}
                onChange={(v) => onStyleChange({ paddingRight: v })}
              />
              <NumberField
                label="B"
                value={st.paddingBottom}
                min={0}
                max={25}
                step={0.5}
                onChange={(v) => onStyleChange({ paddingBottom: v })}
              />
              <NumberField
                label="L"
                value={st.paddingLeft}
                min={0}
                max={25}
                step={0.5}
                onChange={(v) => onStyleChange({ paddingLeft: v })}
              />
            </div>
          </div>

          {/* Hyperlink */}
          <label className="space-y-1 block">
            <span className="text-[10px] text-[var(--ps-text-muted)] block">
              {t.properties.hyperlink}
            </span>
            <input
              type="url"
              dir="ltr"
              value={el.hyperlink || ''}
              onChange={(e) => onChange({ hyperlink: e.target.value || null })}
              placeholder="https://..."
              className="w-full h-7 px-2 rounded border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs outline-none focus:border-blue-500"
            />
          </label>
        </div>
      </Section>
    </>
  );
};

const ImagePropertiesSection: React.FC<{
  el: ImageElement;
  lang: 'fa' | 'en';
  t: ReturnType<typeof getTranslations>;
  replacing: boolean;
  onReplace: () => void;
  onChange: (patch: Partial<ImageElement>) => void;
}> = ({ el, lang, t, replacing, onReplace, onChange }) => {
  const dpi = computeImageDpi(el);

  return (
    <>
      <Section title={t.properties.imageProperties}>
        <button
          onClick={onReplace}
          disabled={replacing}
          className="w-full h-8 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <Upload className="w-3.5 h-3.5" />
          {t.properties.replaceImage}
        </button>

        {el.originalAssetId && el.originalAssetId !== el.assetId && (
          <button
            onClick={() =>
              onChange({
                assetId: el.originalAssetId!,
                crop: { top: 0, right: 0, bottom: 0, left: 0 },
              })
            }
            className="w-full h-7 rounded-md border border-[var(--ps-border)] hover:bg-[var(--ps-surface-subtle)] text-[11px] flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            {t.properties.restoreOriginalImage}
          </button>
        )}

        {/* Print Resolution Indicator */}
        {dpi !== null && (
          <div
            className={`rounded-lg px-2.5 py-2 text-[11px] flex items-center justify-between border ${
              dpi < 150
                ? 'border-amber-300 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                : dpi > 450
                ? 'border-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-300'
                : 'border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
            }`}
          >
            <span>{t.properties.printResolution}</span>
            <span className="font-semibold">
              {formatNumberForLang(dpi, lang)} DPI ·{' '}
              {dpi < 150 ? t.properties.dpiLow : dpi > 450 ? t.properties.dpiHigh : t.properties.dpiGood}
            </span>
          </div>
        )}

        {/* Fit Mode */}
        <div className="space-y-1">
          <span className="text-[10px] text-[var(--ps-text-muted)] block">
            {t.properties.fitMode}
          </span>
          <div className="grid grid-cols-3 gap-1">
            {(
              [
                ['contain', t.properties.fitContain],
                ['cover', t.properties.fitCover],
                ['fill', t.properties.fitFill],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                onClick={() => onChange({ fit: mode })}
                className={`h-7 rounded text-[10px] border cursor-pointer ${
                  el.fit === mode
                    ? 'bg-blue-600 text-white border-blue-600 font-medium'
                    : 'border-[var(--ps-border)] hover:bg-[var(--ps-surface-subtle)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Aspect Lock & Flips */}
        <div className="flex items-center justify-between gap-2 pt-1">
          <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
            <input
              type="checkbox"
              checked={el.lockAspectRatio}
              onChange={(e) => onChange({ lockAspectRatio: e.target.checked })}
              className="accent-blue-600"
            />
            {t.properties.lockAspect}
          </label>
          <div className="flex items-center gap-1">
            <StyleToggleBtn
              active={el.flipX}
              onClick={() => onChange({ flipX: !el.flipX })}
              icon={<FlipHorizontal2 className="w-3.5 h-3.5" />}
            />
            <StyleToggleBtn
              active={el.flipY}
              onClick={() => onChange({ flipY: !el.flipY })}
              icon={<FlipVertical2 className="w-3.5 h-3.5" />}
            />
          </div>
        </div>
      </Section>

      {/* Non-destructive Crop */}
      <Section title={t.properties.crop}>
        <div className="grid grid-cols-2 gap-2">
          {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
            <NumberField
              key={side}
              label={side.toUpperCase()}
              value={Math.round(el.crop[side] * 100)}
              min={0}
              max={80}
              step={1}
              onChange={(v) =>
                onChange({ crop: { ...el.crop, [side]: Math.max(0, Math.min(0.8, v / 100)) } })
              }
            />
          ))}
        </div>
        <button
          onClick={() => onChange({ crop: { top: 0, right: 0, bottom: 0, left: 0 } })}
          className="w-full h-7 rounded border border-[var(--ps-border)] hover:bg-[var(--ps-surface-subtle)] text-[11px] cursor-pointer"
        >
          {t.properties.resetCrop}
        </button>

        <div className="grid grid-cols-2 gap-2 pt-1">
          <NumberField
            label={t.properties.borderRadius}
            value={el.borderRadius}
            min={0}
            max={50}
            step={0.5}
            onChange={(v) => onChange({ borderRadius: v })}
          />
          <NumberField
            label={t.properties.strokeWidth}
            value={el.strokeWidth}
            min={0}
            max={12}
            step={0.5}
            onChange={(v) =>
              onChange({ strokeWidth: v, strokeColor: el.strokeColor || '#334155' })
            }
          />
        </div>
      </Section>
    </>
  );
};

const ShapePropertiesSection: React.FC<{
  el: ShapeElement;
  t: ReturnType<typeof getTranslations>;
  onChange: (patch: Partial<ShapeElement>) => void;
}> = ({ el, t, onChange }) => (
  <Section title={t.properties.shapeProperties}>
    <div className="grid grid-cols-2 gap-2">
      <label className="space-y-1">
        <span className="text-[10px] text-[var(--ps-text-muted)] block">
          {t.properties.fillColor}
        </span>
        <div className="flex items-center gap-1">
          <input
            type="color"
            value={el.fillColor === 'transparent' ? '#ffffff' : el.fillColor}
            onChange={(e) => onChange({ fillColor: e.target.value })}
            className="w-7 h-7 rounded border border-[var(--ps-border)] cursor-pointer"
          />
          <button
            onClick={() => onChange({ fillColor: 'transparent' })}
            className="text-[10px] px-1.5 py-1 rounded border border-[var(--ps-border)] cursor-pointer"
          >
            None
          </button>
        </div>
      </label>

      <label className="space-y-1">
        <span className="text-[10px] text-[var(--ps-text-muted)] block">
          {t.properties.strokeColor}
        </span>
        <input
          type="color"
          value={el.strokeColor === 'transparent' ? '#64748b' : el.strokeColor}
          onChange={(e) => onChange({ strokeColor: e.target.value })}
          className="w-7 h-7 rounded border border-[var(--ps-border)] cursor-pointer"
        />
      </label>

      <NumberField
        label={t.properties.strokeWidth}
        value={el.strokeWidth}
        min={0}
        max={20}
        step={0.25}
        onChange={(v) => onChange({ strokeWidth: v })}
      />
      <NumberField
        label={t.properties.borderRadius}
        value={el.borderRadius}
        min={0}
        max={50}
        step={0.5}
        onChange={(v) => onChange({ borderRadius: v })}
      />
    </div>
  </Section>
);

const LinePropertiesSection: React.FC<{
  el: LineElement;
  t: ReturnType<typeof getTranslations>;
  onChange: (patch: Partial<LineElement>) => void;
}> = ({ el, t, onChange }) => (
  <Section title={t.properties.lineProperties}>
    <div className="grid grid-cols-2 gap-2">
      <label className="space-y-1">
        <span className="text-[10px] text-[var(--ps-text-muted)] block">
          {t.properties.strokeColor}
        </span>
        <input
          type="color"
          value={el.strokeColor}
          onChange={(e) => onChange({ strokeColor: e.target.value })}
          className="w-7 h-7 rounded border border-[var(--ps-border)] cursor-pointer"
        />
      </label>
      <NumberField
        label={t.properties.strokeWidth}
        value={el.strokeWidth}
        min={0.25}
        max={16}
        step={0.25}
        onChange={(v) => onChange({ strokeWidth: v })}
      />
    </div>
    <select
      value={el.strokeStyle}
      onChange={(e) => onChange({ strokeStyle: e.target.value as LineElement['strokeStyle'] })}
      className="w-full h-8 px-2 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs"
    >
      <option value="solid">Solid</option>
      <option value="dashed">Dashed</option>
      <option value="dotted">Dotted</option>
    </select>
  </Section>
);

const BackgroundPropertiesSection: React.FC<{
  el: BackgroundElement;
  t: ReturnType<typeof getTranslations>;
  onActivateRegionTool: () => void;
}> = ({ el, t, onActivateRegionTool }) => (
  <Section title={t.properties.backgroundProperties}>
    <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30 p-2.5 text-[11px] text-amber-800 dark:text-amber-200 space-y-1.5">
      <p className="font-semibold">{t.sidebar.flattenedBadge}</p>
      <p className="leading-relaxed">{el.description || t.properties.extractRegionHint}</p>
    </div>
    <button
      onClick={onActivateRegionTool}
      className="w-full h-8 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
    >
      <Crop className="w-3.5 h-3.5" />
      {t.tools.regionExtract}
    </button>
  </Section>
);

/* -------------------------------------------------------------------------- */
/* Reusable Mini Controls                                                     */
/* -------------------------------------------------------------------------- */

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="space-y-2 pb-3 border-b border-[var(--ps-border)] last:border-b-0">
    <h3 className="text-[11px] font-semibold text-[var(--ps-text-muted)] uppercase tracking-wide">
      {title}
    </h3>
    {children}
  </div>
);

const NumberField: React.FC<{
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (val: number) => void;
}> = ({ label, value, min, max, step = 1, onChange }) => (
  <label className="space-y-1 block">
    <span className="text-[10px] text-[var(--ps-text-muted)] block truncate">{label}</span>
    <input
      type="number"
      dir="ltr"
      value={Number.isFinite(value) ? value : 0}
      min={min}
      max={max}
      step={step}
      onChange={(e) => {
        const parsed = parseFloat(e.target.value);
        if (!Number.isNaN(parsed)) onChange(parsed);
      }}
      className="w-full h-7 px-2 rounded border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs font-mono outline-none focus:border-blue-500"
    />
  </label>
);

const StyleToggleBtn: React.FC<{
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
}> = ({ active, onClick, icon }) => (
  <button
    onClick={onClick}
    className={`h-7 rounded border flex items-center justify-center transition-colors cursor-pointer ${
      active
        ? 'bg-blue-600 text-white border-blue-600'
        : 'border-[var(--ps-border)] hover:bg-[var(--ps-surface-subtle)]'
    }`}
  >
    {icon}
  </button>
);

const ActionBtn: React.FC<{
  onClick: () => void;
  danger?: boolean;
  children: React.ReactNode;
}> = ({ onClick, danger, children }) => (
  <button
    onClick={onClick}
    className={`h-8 rounded-md border text-xs font-medium cursor-pointer transition-colors ${
      danger
        ? 'border-red-300 text-red-600 hover:bg-red-50 dark:border-red-800 dark:hover:bg-red-950/40'
        : 'border-[var(--ps-border)] hover:bg-[var(--ps-surface-subtle)]'
    }`}
  >
    {children}
  </button>
);

const AlignmentGrid: React.FC<{
  onAlign: (mode: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom') => void;
  onDistribute: (axis: 'horizontal' | 'vertical') => void;
  canDistribute: boolean;
  t: ReturnType<typeof getTranslations>;
}> = ({ onAlign, onDistribute, canDistribute, t }) => (
  <div className="space-y-1.5 pt-1">
    <div className="grid grid-cols-6 gap-1">
      <IconSmallBtn title={t.properties.alignLeft} onClick={() => onAlign('left')} icon={<AlignStartVertical className="w-3.5 h-3.5" />} />
      <IconSmallBtn title={t.properties.alignCenter} onClick={() => onAlign('center')} icon={<AlignCenterVertical className="w-3.5 h-3.5" />} />
      <IconSmallBtn title={t.properties.alignRight} onClick={() => onAlign('right')} icon={<AlignEndVertical className="w-3.5 h-3.5" />} />
      <IconSmallBtn title={t.properties.alignTop} onClick={() => onAlign('top')} icon={<AlignStartHorizontal className="w-3.5 h-3.5" />} />
      <IconSmallBtn title={t.properties.alignMiddle} onClick={() => onAlign('middle')} icon={<AlignCenterHorizontal className="w-3.5 h-3.5" />} />
      <IconSmallBtn title={t.properties.alignBottom} onClick={() => onAlign('bottom')} icon={<AlignEndHorizontal className="w-3.5 h-3.5" />} />
    </div>
    {canDistribute && (
      <div className="grid grid-cols-2 gap-1">
        <button
          onClick={() => onDistribute('horizontal')}
          className="h-7 rounded border border-[var(--ps-border)] hover:bg-[var(--ps-surface-subtle)] text-[11px] flex items-center justify-center gap-1 cursor-pointer"
        >
          <AlignHorizontalDistributeCenter className="w-3.5 h-3.5" />
          {t.properties.distributeH}
        </button>
        <button
          onClick={() => onDistribute('vertical')}
          className="h-7 rounded border border-[var(--ps-border)] hover:bg-[var(--ps-surface-subtle)] text-[11px] flex items-center justify-center gap-1 cursor-pointer"
        >
          <AlignVerticalDistributeCenter className="w-3.5 h-3.5" />
          {t.properties.distributeV}
        </button>
      </div>
    )}
  </div>
);

const IconSmallBtn: React.FC<{ title: string; onClick: () => void; icon: React.ReactNode }> = ({
  title,
  onClick,
  icon,
}) => (
  <button
    onClick={onClick}
    title={title}
    className="h-7 rounded border border-[var(--ps-border)] hover:bg-[var(--ps-surface-subtle)] flex items-center justify-center text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
  >
    {icon}
  </button>
);
