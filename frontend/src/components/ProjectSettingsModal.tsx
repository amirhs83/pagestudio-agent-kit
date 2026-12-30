import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileArchive,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { SourcePdfViewer } from './SourcePdfViewer';
import { getTranslations } from '../i18n/translations';
import { downloadProjectArchiveBlob, uploadProjectFont } from '../services/api';
import { useEditorStore } from '../store/editorStore';
import type { LanguageCode } from '../types/document';

type SettingsTab = 'general' | 'fonts' | 'source' | 'system';

export const ProjectSettingsModal: React.FC = () => {
  const {
    lang,
    project,
    capabilities,
    settingsModalOpen,
    setModal,
    updateProjectMeta,
    registerFont,
    saveNow,
  } = useEditorStore();
  const t = getTranslations(lang);
  const [tab, setTab] = useState<SettingsTab>('general');
  const fontInputRef = useRef<HTMLInputElement>(null);

  if (!settingsModalOpen || !project) return null;

  const handleUploadFont = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await uploadProjectFont(project.id, file);
      registerFont(res.font, res.asset);
    } finally {
      e.target.value = '';
    }
  };

  const handleExportArchive = async () => {
    await saveNow();
    const blob = await downloadProjectArchiveBlob(project);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.name || project.id}.pagesstudio`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-2xl rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-3.5 border-b border-[var(--ps-border)] flex items-center justify-between">
          <h2 className="text-sm font-bold">{t.settingsModal.title}</h2>
          <button
            onClick={() => setModal('settings', false)}
            className="p-1 rounded hover:bg-[var(--ps-surface-subtle)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-2 border-b border-[var(--ps-border)] flex items-center gap-1 text-xs">
          {(
            [
              ['general', t.settingsModal.generalTab],
              ['fonts', t.settingsModal.fontsTab],
              ['source', t.settingsModal.sourceTab],
              ['system', t.settingsModal.systemTab],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-3 py-2 border-b-2 transition-colors cursor-pointer ${
                tab === id
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400 font-semibold'
                  : 'border-transparent text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1">
          {tab === 'general' && (
            <div className="space-y-4">
              <label className="space-y-1 block">
                <span className="text-[11px] text-[var(--ps-text-muted)] block">
                  {t.importModal.projectNameLabel}
                </span>
                <input
                  type="text"
                  value={project.name}
                  onChange={(e) => updateProjectMeta({ name: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs"
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-[11px] text-[var(--ps-text-muted)] block">
                  {t.settingsModal.projectDesc}
                </span>
                <textarea
                  rows={3}
                  value={project.description}
                  onChange={(e) => updateProjectMeta({ description: e.target.value })}
                  className="w-full p-2.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs"
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-[11px] text-[var(--ps-text-muted)] block">
                  {t.settingsModal.defaultDocLang}
                </span>
                <select
                  value={project.defaultLanguage}
                  onChange={(e) =>
                    updateProjectMeta({ defaultLanguage: e.target.value as LanguageCode })
                  }
                  className="h-9 px-3 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs"
                >
                  <option value="fa">فارسی (RTL)</option>
                  <option value="en">English (LTR)</option>
                </select>
              </label>

              <div className="pt-2 border-t border-[var(--ps-border)]">
                <button
                  onClick={() => void handleExportArchive()}
                  className="h-9 px-4 rounded-lg border border-[var(--ps-border)] hover:bg-[var(--ps-surface-subtle)] text-xs font-medium flex items-center gap-2 cursor-pointer"
                >
                  <FileArchive className="w-4 h-4 text-blue-600" />
                  {t.settingsModal.exportArchiveBtn}
                </button>
              </div>
            </div>
          )}

          {tab === 'fonts' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[var(--ps-text-muted)]">
                  {project.fonts.length} fonts
                </span>
                <button
                  onClick={() => fontInputRef.current?.click()}
                  className="h-8 px-3 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {t.properties.uploadFont}
                </button>
                <input
                  ref={fontInputRef}
                  type="file"
                  accept=".ttf,.otf,.woff,.woff2"
                  onChange={handleUploadFont}
                  className="hidden"
                />
              </div>

              <div className="space-y-2">
                {project.fonts.map((f) => (
                  <div
                    key={f.id}
                    className="rounded-lg border border-[var(--ps-border)] p-3 flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="font-semibold">{f.family}</div>
                      <div className="text-[11px] text-[var(--ps-text-muted)]">
                        {f.filename} · {f.format.toUpperCase()} · {f.licenseNote}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 text-[10px]">
                      <span
                        className={`px-2 py-0.5 rounded-full font-medium ${
                          f.embeddingPermission === 'restricted'
                            ? 'bg-red-500/15 text-red-600'
                            : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {t.settingsModal.fontLicense}: {f.embeddingPermission}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-[var(--ps-surface-subtle)]">
                        {t.settingsModal.persianSupport}:{' '}
                        {f.supportsPersian ? t.settingsModal.yes : t.settingsModal.no}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'source' && (
            <div className="space-y-3">
              {project.sourceFile ? (
                <>
                  <div className="rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
                      <div>
                        <p className="font-semibold">{project.sourceFile.filename}</p>
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          {t.settingsModal.sourceUntouched}
                        </p>
                      </div>
                    </div>
                    {project.assets[project.sourceFile.assetId]?.url && (
                      <a
                        href={project.assets[project.sourceFile.assetId].url}
                        download={project.sourceFile.filename}
                        className="h-8 px-3 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] flex items-center gap-1.5 text-[11px] font-medium shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Original
                      </a>
                    )}
                  </div>
                  <div className="rounded-lg border border-[var(--ps-border)] p-3 font-mono text-[11px] space-y-1">
                    <div>MIME: {project.sourceFile.mimeType}</div>
                    <div>Size: {Math.max(1, Math.round(project.sourceFile.sizeBytes / 1024))} KB</div>
                    <div className="break-all">SHA-256: {project.sourceFile.sha256}</div>
                  </div>
                  {project.sourceFile.mimeType === 'application/pdf' &&
                    project.assets[project.sourceFile.assetId]?.url && (
                      <SourcePdfViewer url={project.assets[project.sourceFile.assetId].url} />
                    )}
                </>
              ) : (
                <p className="text-[var(--ps-text-muted)]">{t.settingsModal.noSource}</p>
              )}
            </div>
          )}

          {tab === 'system' && capabilities && (
            <div className="space-y-2.5">
              <div className="rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 p-3 text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{t.dashboard.offlineBadge}</span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <SysRow label="OS" value={capabilities.os} />
                <SysRow label="Python" value={capabilities.pythonVersion} />
                <SysRow label="DOCX Engine" value={capabilities.docxStrategy} />
                <SysRow label="PDF Export Engine" value={capabilities.pdfExportStrategy} />
                <SysRow label="PyMuPDF" value={capabilities.engines.pymupdf ? 'Available' : 'Missing'} />
                <SysRow label="OpenCV" value={capabilities.engines.opencv ? 'Available' : 'Missing'} />
                <SysRow label="fontTools" value={capabilities.engines.fontTools ? 'Available' : 'Missing'} />
                <SysRow
                  label="Tesseract OCR"
                  value={
                    capabilities.engines.tesseract
                      ? capabilities.engines.tesseractLanguages.join(', ') || 'Installed'
                      : 'Not Installed'
                  }
                />
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-[var(--ps-border)] flex justify-end">
          <button
            onClick={() => setModal('settings', false)}
            className="h-8 px-4 rounded-lg border border-[var(--ps-border)] hover:bg-[var(--ps-surface-subtle)] text-xs font-medium cursor-pointer"
          >
            {t.settingsModal.close}
          </button>
        </div>
      </div>
    </div>
  );
};

const SysRow: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="rounded border border-[var(--ps-border)] px-3 py-2 flex items-center justify-between gap-2">
    <span className="text-[var(--ps-text-muted)]">{label}</span>
    <span className="font-mono font-medium truncate">{value}</span>
  </div>
);
