import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Info,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import { getTranslations } from '../i18n/translations';
import { importDocumentFiles } from '../services/api';
import { useEditorStore } from '../store/editorStore';
import type { PaperPreset, ProjectDocument } from '../types/document';
import { formatNumberForLang } from '../utils/documentHelpers';

export const ImportModal: React.FC = () => {
  const { lang, importModalOpen, capabilities, setModal, openProject } = useEditorStore();
  const t = getTranslations(lang);
  const inputRef = useRef<HTMLInputElement>(null);

  const [files, setFiles] = useState<File[]>([]);
  const [projectName, setProjectName] = useState('');
  const [pagePreset, setPagePreset] = useState<PaperPreset>('A4');
  const [runOcr, setRunOcr] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importedDoc, setImportedDoc] = useState<ProjectDocument | null>(null);
  const [dragging, setDragging] = useState(false);

  if (!importModalOpen) return null;

  const resetAndClose = () => {
    setFiles([]);
    setProjectName('');
    setAnalyzing(false);
    setError(null);
    setImportedDoc(null);
    setModal('import', false);
  };

  const handleSelectFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const arr = Array.from(fileList);
    setFiles(arr);
    setError(null);
    setImportedDoc(null);
    if (!projectName && arr[0]) {
      setProjectName(arr[0].name.replace(/\.[^.]+$/, ''));
    }
  };

  const handleAnalyze = async () => {
    if (files.length === 0) return;
    setAnalyzing(true);
    setError(null);
    try {
      const doc = await importDocumentFiles(files, {
        projectName: projectName.trim() || undefined,
        pagePreset,
        runOcr,
      });
      setImportedDoc(doc);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setAnalyzing(false);
    }
  };

  const isImageBatch =
    files.length > 0 &&
    files.every((f) => /\.(png|jpe?g|webp)$/i.test(f.name));

  const report = importedDoc?.importReport;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-xl rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--ps-border)] flex items-center justify-between">
          <h2 className="text-sm font-bold">{t.importModal.title}</h2>
          <button
            onClick={resetAndClose}
            className="p-1 rounded hover:bg-[var(--ps-surface-subtle)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {/* Step 1: File Selection */}
          {!analyzing && !importedDoc && (
            <>
              <div
                onClick={() => inputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  handleSelectFiles(e.dataTransfer.files);
                }}
                className={`rounded-xl border-2 border-dashed p-8 text-center transition-colors cursor-pointer space-y-2 ${
                  dragging
                    ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/30'
                    : 'border-[var(--ps-border)] hover:border-blue-400 bg-[var(--ps-surface-subtle)]/40'
                }`}
              >
                <Upload className="w-8 h-8 mx-auto text-blue-600 dark:text-blue-400" />
                <p className="text-sm font-semibold">{t.importModal.dropzoneTitle}</p>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  {t.importModal.dropzoneFormats}
                </p>
                <input
                  ref={inputRef}
                  type="file"
                  multiple
                  accept=".pdf,.docx,.jpg,.jpeg,.png,.webp,.txt,.pagesstudio"
                  onChange={(e) => handleSelectFiles(e.target.files)}
                  className="hidden"
                />
              </div>

              {files.length > 0 && (
                <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-subtle)]/50 p-3 space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {files.map((f, i) => (
                      <span
                        key={i}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[var(--ps-surface)] border border-[var(--ps-border)] text-[11px]"
                      >
                        <FileText className="w-3 h-3 text-blue-600" />
                        {f.name} ({Math.max(1, Math.round(f.size / 1024))} KB)
                      </span>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--ps-text-muted)] block">
                        {t.importModal.projectNameLabel}
                      </span>
                      <input
                        type="text"
                        value={projectName}
                        onChange={(e) => setProjectName(e.target.value)}
                        className="w-full h-8 px-2.5 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs outline-none focus:border-blue-500"
                      />
                    </label>

                    {isImageBatch && (
                      <label className="space-y-1">
                        <span className="text-[11px] text-[var(--ps-text-muted)] block">
                          {t.importModal.pagePresetForImages}
                        </span>
                        <select
                          value={pagePreset}
                          onChange={(e) => setPagePreset(e.target.value as PaperPreset)}
                          className="w-full h-8 px-2 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs"
                        >
                          <option value="A4">A4</option>
                          <option value="A5">A5</option>
                          <option value="A3">A3</option>
                          <option value="Letter">Letter</option>
                          <option value="Legal">Legal</option>
                        </select>
                      </label>
                    )}
                  </div>

                  <label className="flex items-center gap-2 pt-1 cursor-pointer text-[11px]">
                    <input
                      type="checkbox"
                      checked={runOcr}
                      onChange={(e) => setRunOcr(e.target.checked)}
                      className="accent-blue-600"
                    />
                    <span>{t.importModal.enableLocalOcr}</span>
                    {capabilities && !capabilities.engines.tesseract && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-400">
                        Tesseract not installed
                      </span>
                    )}
                  </label>
                </div>
              )}

              {error && (
                <div className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/40 p-3 text-red-700 dark:text-red-300 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}
            </>
          )}

          {/* Step 2: Analyzing Progress */}
          {analyzing && (
            <div className="py-12 text-center space-y-3">
              <Loader2 className="w-9 h-9 mx-auto animate-spin text-blue-600" />
              <p className="text-sm font-semibold">{t.importModal.analyzing}</p>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                {files.map((f) => f.name).join(', ')}
              </p>
            </div>
          )}

          {/* Step 3-5: Analysis Report & Warnings */}
          {importedDoc && !analyzing && (
            <div className="space-y-4">
              <div className="rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <div>
                    <p className="font-semibold text-sm">{t.importModal.analysisComplete}</p>
                    {report && (
                      <p className="text-[11px] text-[var(--ps-text-muted)]">
                        {t.importModal.engineUsed}: {report.engineUsed}
                      </p>
                    )}
                  </div>
                </div>
                {report && (
                  <div className="text-center px-3 py-1 rounded-lg bg-[var(--ps-surface)] border border-[var(--ps-border)]">
                    <div className="text-base font-bold text-blue-600 dark:text-blue-400">
                      {formatNumberForLang(report.qualityScore, lang)}%
                    </div>
                    <div className="text-[10px] text-[var(--ps-text-muted)]">
                      {t.importModal.qualityAssessment}
                    </div>
                  </div>
                )}
              </div>

              {report && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <StatBox
                      label={t.importModal.pages}
                      value={formatNumberForLang(report.pageCount, lang)}
                    />
                    <StatBox
                      label={t.importModal.textBlocks}
                      value={formatNumberForLang(report.textBlockCount, lang)}
                    />
                    <StatBox
                      label={t.importModal.images}
                      value={formatNumberForLang(report.imageCount, lang)}
                    />
                    <StatBox
                      label={t.importModal.shapesTables}
                      value={formatNumberForLang(report.shapeCount + report.tableCount, lang)}
                    />
                  </div>

                  <div className="rounded-lg border border-[var(--ps-border)] p-3 space-y-1.5 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--ps-text-muted)]">
                        {t.importModal.qualityAssessment}:
                      </span>
                      <span className="font-semibold">
                        {t.importModal.qualityLabels[report.qualityLabel]}
                      </span>
                    </div>
                    {report.detectedFonts.length > 0 && (
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[var(--ps-text-muted)] shrink-0">
                          {t.importModal.detectedFonts}:
                        </span>
                        <span className="font-mono text-[10px] text-end">
                          {report.detectedFonts.slice(0, 8).join(', ')}
                        </span>
                      </div>
                    )}
                    {report.missingFonts.length > 0 && (
                      <div className="flex items-start justify-between gap-2 text-amber-700 dark:text-amber-400">
                        <span className="shrink-0">{t.importModal.missingFonts}:</span>
                        <span className="font-mono text-[10px] text-end">
                          {report.missingFonts.join(', ')}
                        </span>
                      </div>
                    )}
                  </div>

                  {report.warnings.length > 0 && (
                    <div className="space-y-1.5">
                      <h4 className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                        {t.importModal.warningsTitle}
                      </h4>
                      {report.warnings.map((w, idx) => (
                        <div
                          key={idx}
                          className={`rounded-lg p-2.5 border text-[11px] flex items-start gap-2 ${
                            w.severity === 'warning'
                              ? 'border-amber-300 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200'
                              : 'border-blue-200 bg-blue-50/60 dark:bg-blue-950/30 text-blue-800 dark:text-blue-200'
                          }`}
                        >
                          {w.severity === 'warning' ? (
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          ) : (
                            <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          )}
                          <span className="leading-relaxed">
                            {lang === 'fa' ? w.messageFa : w.messageEn}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[var(--ps-border)] bg-[var(--ps-surface-subtle)]/40 flex items-center justify-end gap-2">
          <button
            onClick={resetAndClose}
            className="h-9 px-3.5 rounded-lg border border-[var(--ps-border)] hover:bg-[var(--ps-surface-subtle)] text-xs font-medium cursor-pointer"
          >
            {t.importModal.cancel}
          </button>

          {!importedDoc ? (
            <button
              onClick={() => void handleAnalyze()}
              disabled={files.length === 0 || analyzing}
              className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-40 cursor-pointer"
            >
              {t.importModal.startImport}
            </button>
          ) : (
            <button
              onClick={() => {
                const docToOpen = importedDoc;
                resetAndClose();
                openProject(docToOpen);
              }}
              className="h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer"
            >
              {t.importModal.openInEditor}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

const StatBox: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-subtle)]/40 p-2.5 text-center">
    <div className="text-base font-bold">{value}</div>
    <div className="text-[10px] text-[var(--ps-text-muted)] mt-0.5">{label}</div>
  </div>
);
