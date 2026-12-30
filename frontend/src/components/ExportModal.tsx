import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Download, Loader2, X } from 'lucide-react';
import { getTranslations } from '../i18n/translations';
import { exportProjectIllustrator, exportProjectPdf } from '../services/api';
import { useEditorStore } from '../store/editorStore';
import type { ExportPdfOptions, ExportValidationReport } from '../types/document';
import { formatNumberForLang } from '../utils/documentHelpers';

export const ExportModal: React.FC = () => {
  const { lang, project, activePageIndex, exportModalOpen, setModal, saveNow } = useEditorStore();
  const t = getTranslations(lang);

  const [quality, setQuality] = useState<ExportPdfOptions['quality']>('high');
  const [pageSelection, setPageSelection] = useState<ExportPdfOptions['pageSelection']>('all');
  const [customRange, setCustomRange] = useState('1');
  const [embedFonts, setEmbedFonts] = useState(true);
  const [pdfA, setPdfA] = useState(false);
  const [includeBleed, setIncludeBleed] = useState(false);
  const [includeCropMarks, setIncludeCropMarks] = useState(false);

  const [exporting, setExporting] = useState(false);
  const [exportingSvg, setExportingSvg] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [validation, setValidation] = useState<ExportValidationReport | null>(null);

  if (!exportModalOpen || !project) return null;

  const handleExport = async () => {
    setExporting(true);
    setError(null);
    setValidation(null);
    try {
      await saveNow();
      const options: ExportPdfOptions = {
        quality,
        pageSelection,
        currentPageIndex: activePageIndex,
        customRange,
        pdfA,
        includeBleed,
        includeCropMarks,
        embedFonts,
      };
      // Pass any client-side data: URL assets inline so offline assets export cleanly too
      const inlineAssets: Record<string, string> = {};
      for (const [id, rec] of Object.entries(project.assets)) {
        if (rec.url.startsWith('data:')) {
          inlineAssets[id] = rec.url;
        }
      }

      const { blob, validation: val } = await exportProjectPdf(project, options, inlineAssets);
      setValidation(val);

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.name || 'pagestudio-document'}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF Export failed');
    } finally {
      setExporting(false);
    }
  };

  const handleExportIllustrator = async () => {
    setExportingSvg(true);
    setError(null);
    try {
      await saveNow();
      const options: ExportPdfOptions = {
        quality,
        pageSelection,
        currentPageIndex: activePageIndex,
        customRange,
        pdfA,
        includeBleed,
        includeCropMarks,
        embedFonts,
      };
      const inlineAssets: Record<string, string> = {};
      for (const [id, rec] of Object.entries(project.assets)) {
        if (rec.url.startsWith('data:')) inlineAssets[id] = rec.url;
      }
      const { blob, filename } = await exportProjectIllustrator(project, options, inlineAssets);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Illustrator SVG export failed');
    } finally {
      setExportingSvg(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--ps-border)] flex items-center justify-between">
          <h2 className="text-sm font-bold">{t.exportModal.title}</h2>
          <button
            onClick={() => setModal('export', false)}
            className="p-1 rounded hover:bg-[var(--ps-surface-subtle)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {/* Quality */}
          <div className="space-y-1.5">
            <span className="font-semibold text-[11px] text-[var(--ps-text-muted)] block">
              {t.exportModal.quality}
            </span>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ['standard', t.exportModal.qualityStandard],
                  ['high', t.exportModal.qualityHigh],
                  ['print', t.exportModal.qualityPrint],
                ] as const
              ).map(([q, label]) => (
                <button
                  key={q}
                  onClick={() => setQuality(q)}
                  className={`p-2 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                    quality === q
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                      : 'border-[var(--ps-border)] hover:bg-[var(--ps-surface-subtle)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Page Range */}
          <div className="space-y-2">
            <span className="font-semibold text-[11px] text-[var(--ps-text-muted)] block">
              {t.exportModal.pageRange}
            </span>
            <div className="space-y-1.5">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="pageSelection"
                  checked={pageSelection === 'all'}
                  onChange={() => setPageSelection('all')}
                  className="accent-blue-600"
                />
                <span>
                  {t.exportModal.allPages} ({formatNumberForLang(project.pages.length, lang)})
                </span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="pageSelection"
                  checked={pageSelection === 'current'}
                  onChange={() => setPageSelection('current')}
                  className="accent-blue-600"
                />
                <span>
                  {t.exportModal.currentPage} ({formatNumberForLang(activePageIndex + 1, lang)})
                </span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="pageSelection"
                  checked={pageSelection === 'custom'}
                  onChange={() => setPageSelection('custom')}
                  className="accent-blue-600"
                />
                <span>{t.exportModal.customRange}</span>
              </label>
              {pageSelection === 'custom' && (
                <input
                  type="text"
                  dir="ltr"
                  value={customRange}
                  onChange={(e) => setCustomRange(e.target.value)}
                  placeholder="1-3, 5"
                  className="w-full h-8 px-2.5 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs font-mono outline-none focus:border-blue-500"
                />
              )}
            </div>
          </div>

          {/* Advanced Print & Archive Options */}
          <div className="space-y-2 pt-1 border-t border-[var(--ps-border)]">
            <span className="font-semibold text-[11px] text-[var(--ps-text-muted)] block pt-1">
              {t.exportModal.advanced}
            </span>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={embedFonts}
                onChange={(e) => setEmbedFonts(e.target.checked)}
                className="accent-blue-600"
              />
              <span>{t.exportModal.embedFonts}</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={pdfA}
                onChange={(e) => setPdfA(e.target.checked)}
                className="accent-blue-600"
              />
              <span>{t.exportModal.pdfA}</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includeBleed}
                onChange={(e) => setIncludeBleed(e.target.checked)}
                className="accent-blue-600"
              />
              <span>{t.exportModal.includeBleed}</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includeCropMarks}
                onChange={(e) => setIncludeCropMarks(e.target.checked)}
                className="accent-blue-600"
              />
              <span>{t.exportModal.includeCropMarks}</span>
            </label>
          </div>

          {error && (
            <div className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/40 p-3 text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Post-export PyMuPDF Validation Report */}
          {validation && (
            <div className="rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 space-y-1.5 text-[11px]">
              <div className="font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                {t.exportModal.validationSuccess}
              </div>
              <div className="grid grid-cols-2 gap-1.5 pt-1 text-[var(--ps-text)]">
                <div>
                  {t.exportModal.verifiedDims}:{' '}
                  <strong>{validation.dimensionsValid ? '✓' : '✗'}</strong> (
                  {formatNumberForLang(validation.pageCount, lang)}{' '}
                  {t.dashboard.pagesCount})
                </div>
                <div>
                  {t.exportModal.fileSize}:{' '}
                  <strong>{Math.max(1, Math.round(validation.sizeBytes / 1024))} KB</strong>
                </div>
                <div>
                  {t.exportModal.selectableText}:{' '}
                  <strong>{formatNumberForLang(validation.totalTextChars, lang)}</strong>
                </div>
                <div>
                  {t.exportModal.embeddedFonts}:{' '}
                  <strong>{formatNumberForLang(validation.embeddedFonts.length, lang)}</strong>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-[var(--ps-border)] bg-[var(--ps-surface-subtle)]/40 flex flex-wrap items-center justify-end gap-2">
          <button
            onClick={() => setModal('export', false)}
            className="h-9 px-3.5 rounded-lg border border-[var(--ps-border)] hover:bg-[var(--ps-surface-subtle)] text-xs font-medium cursor-pointer"
          >
            {t.exportModal.close}
          </button>
          <button
            onClick={() => void handleExportIllustrator()}
            disabled={exportingSvg || exporting}
            className="h-9 px-3.5 rounded-lg border border-orange-500/50 bg-orange-500/10 hover:bg-orange-500/20 text-orange-700 dark:text-orange-300 text-xs font-medium flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            {exportingSvg ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            {t.exportModal.exportIllustratorBtn}
          </button>
          <button
            onClick={() => void handleExport()}
            disabled={exporting || exportingSvg}
            className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            {exporting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                {t.exportModal.exporting}
              </>
            ) : (
              <>
                <Download className="w-3.5 h-3.5" />
                {t.exportModal.exportButton}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
