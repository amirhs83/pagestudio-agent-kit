import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  FileArchive,
  FilePlus2,
  FileText,
  FolderOpen,
  Globe,
  HardDrive,
  Layers,
  Moon,
  Search,
  Sun,
  Trash2,
  Upload,
  AlertCircle,
} from 'lucide-react';
import { getTranslations } from '../i18n/translations';
import {
  deleteBackendProject,
  duplicateBackendProject,
  fetchBackendProject,
  importArchiveFile,
  listBackendProjects,
  saveBackendProject,
} from '../services/api';
import {
  deleteProjectFromIndexedDb,
  getProjectFromIndexedDb,
  listIndexedDbProjects,
  saveProjectToIndexedDb,
} from '../services/indexedDb';
import { useEditorStore } from '../store/editorStore';
import type { PaperPreset, ProjectSummary } from '../types/document';
import { createBlankProject, formatNumberForLang } from '../utils/documentHelpers';

export const Dashboard: React.FC = () => {
  const {
    lang,
    theme,
    capabilities,
    backendOnline,
    setLang,
    setTheme,
    openProject,
    setModal,
  } = useEditorStore();
  const t = getTranslations(lang);

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [newPreset, setNewPreset] = useState<PaperPreset>('A4');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const archiveInputRef = useRef<HTMLInputElement>(null);

  const loadProjects = async () => {
    setLoading(true);
    setErrorMsg(null);
    const merged = new Map<string, ProjectSummary>();
    try {
      const idbList = await listIndexedDbProjects();
      for (const p of idbList) {
        merged.set(p.id, { ...p, source: 'indexeddb' });
      }
    } catch {
      /* ignore */
    }
    try {
      const backendList = await listBackendProjects();
      for (const p of backendList) {
        const existing = merged.get(p.id);
        merged.set(p.id, {
          ...p,
          source: existing ? 'both' : 'backend',
        });
      }
    } catch {
      /* offline mode handled gracefully */
    }
    const sorted = Array.from(merged.values()).sort((a, b) =>
      (b.updatedAt || '').localeCompare(a.updatedAt || '')
    );
    setProjects(sorted);
    setLoading(false);
  };

  useEffect(() => {
    void loadProjects();
  }, []);

  const filtered = useMemo(() => {
    if (!search.trim()) return projects;
    const q = search.toLowerCase();
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.sourceFilename || '').toLowerCase().includes(q)
    );
  }, [projects, search]);

  const handleCreateBlank = async () => {
    const defaultTitle =
      lang === 'fa'
        ? `سند جدید ${formatNumberForLang(projects.length + 1, 'fa')}`
        : `Untitled Document ${projects.length + 1}`;
    const doc = createBlankProject(defaultTitle, newPreset, lang);
    await saveProjectToIndexedDb(doc);
    try {
      await saveBackendProject(doc);
    } catch {
      /* offline fallback OK */
    }
    openProject(doc);
  };

  const handleOpenProject = async (summary: ProjectSummary) => {
    setErrorMsg(null);
    try {
      const doc = await fetchBackendProject(summary.id);
      openProject(doc);
      return;
    } catch {
      const localDoc = await getProjectFromIndexedDb(summary.id);
      if (localDoc) {
        openProject(localDoc);
        return;
      }
      setErrorMsg(
        lang === 'fa'
          ? 'باز کردن پروژه ناموفق بود.'
          : 'Failed to open project.'
      );
    }
  };

  const handleDuplicate = async (e: React.MouseEvent, summary: ProjectSummary) => {
    e.stopPropagation();
    try {
      const dup = await duplicateBackendProject(summary.id);
      await saveProjectToIndexedDb(dup);
      await loadProjects();
    } catch {
      const localDoc = await getProjectFromIndexedDb(summary.id);
      if (localDoc) {
        const copy = {
          ...structuredClone(localDoc),
          id: `proj-${Date.now().toString(36)}`,
          name: `${localDoc.name} (${lang === 'fa' ? 'کپی' : 'Copy'})`,
          updatedAt: new Date().toISOString(),
        };
        await saveProjectToIndexedDb(copy);
        await loadProjects();
      }
    }
  };

  const handleDelete = async (e: React.MouseEvent, summary: ProjectSummary) => {
    e.stopPropagation();
    if (!window.confirm(t.dashboard.confirmDelete)) return;
    await deleteProjectFromIndexedDb(summary.id);
    try {
      await deleteBackendProject(summary.id);
    } catch {
      /* ignore */
    }
    await loadProjects();
  };

  const handleArchiveUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    try {
      const doc = await importArchiveFile(file);
      openProject(doc);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Archive import failed');
    } finally {
      e.target.value = '';
    }
  };

  const formatDate = (iso: string) => {
    if (!iso) return '—';
    try {
      return new Intl.DateTimeFormat(lang === 'fa' ? 'fa-IR' : 'en-US', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(iso));
    } catch {
      return iso.slice(0, 16).replace('T', ' ');
    }
  };

  return (
    <div className="h-full flex flex-col bg-[var(--ps-bg)] text-[var(--ps-text)] overflow-hidden">
      {/* Top Bar */}
      <header className="h-14 px-6 border-b border-[var(--ps-border)] bg-[var(--ps-surface)] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shadow-sm">
            <Layers className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold tracking-tight">{t.appName}</h1>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 font-medium">
                {t.dashboard.offlineBadge}
              </span>
            </div>
            <p className="text-[11px] text-[var(--ps-text-muted)] leading-tight">
              {t.appSubtitle}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setLang(lang === 'fa' ? 'en' : 'fa')}
            className="h-8 px-3 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] hover:bg-[var(--ps-surface-subtle)] text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Globe className="w-3.5 h-3.5" />
            {t.toolbar.switchLang}
          </button>
          <button
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            title={theme === 'dark' ? t.toolbar.themeLight : t.toolbar.themeDark}
            className="h-8 w-8 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] hover:bg-[var(--ps-surface-subtle)] flex items-center justify-center transition-colors cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-6 py-8">
        <div className="max-w-6xl mx-auto space-y-8">
          {/* Hero Action Strip */}
          <section className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 shadow-xs">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="space-y-1.5">
                <h2 className="text-xl font-bold tracking-tight">{t.dashboard.title}</h2>
                <p className="text-sm text-[var(--ps-text-muted)] max-w-2xl">
                  {t.dashboard.subtitle}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  onClick={() => setModal('import', true)}
                  className="h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium flex items-center gap-2 shadow-xs transition-colors cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  {t.dashboard.importDocument}
                </button>

                <div className="flex items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] overflow-hidden">
                  <button
                    onClick={() => void handleCreateBlank()}
                    className="h-10 px-3.5 hover:bg-[var(--ps-surface-subtle)] text-sm font-medium flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <FilePlus2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    {t.dashboard.newProject}
                  </button>
                  <select
                    aria-label="Paper preset"
                    value={newPreset}
                    onChange={(e) => setNewPreset(e.target.value as PaperPreset)}
                    className="h-10 px-2 border-s border-[var(--ps-border)] bg-[var(--ps-surface-subtle)] text-xs font-medium outline-none cursor-pointer"
                  >
                    <option value="A4">A4</option>
                    <option value="A5">A5</option>
                    <option value="A3">A3</option>
                    <option value="Letter">Letter</option>
                    <option value="Legal">Legal</option>
                  </select>
                </div>

                <button
                  onClick={() => archiveInputRef.current?.click()}
                  className="h-10 px-3.5 rounded-lg border border-[var(--ps-border)] hover:bg-[var(--ps-surface-subtle)] text-sm font-medium flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <FileArchive className="w-4 h-4 text-[var(--ps-text-muted)]" />
                  {t.dashboard.importArchive}
                </button>
                <input
                  ref={archiveInputRef}
                  type="file"
                  accept=".pagesstudio,.zip"
                  onChange={handleArchiveUpload}
                  className="hidden"
                />
              </div>
            </div>

            {/* Local Capabilities Status Strip */}
            <div className="mt-5 pt-4 border-t border-[var(--ps-border)] flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[var(--ps-text-muted)]">
              <span className="font-medium text-[var(--ps-text)] flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                {t.dashboard.localEngines}:
              </span>
              {!backendOnline ? (
                <span className="text-amber-600 dark:text-amber-400 flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5" />
                  {t.dashboard.backendOffline}
                </span>
              ) : capabilities ? (
                <>
                  <CapabilityBadge label="PyMuPDF (PDF)" active={capabilities.engines.pymupdf} />
                  <CapabilityBadge
                    label={
                      capabilities.engines.msWord
                        ? 'DOCX (MS Word)'
                        : capabilities.engines.libreOffice
                        ? 'DOCX (LibreOffice)'
                        : 'DOCX (Native Engine)'
                    }
                    active={capabilities.engines.pythonDocx}
                  />
                  <CapabilityBadge
                    label="Chromium PDF Export"
                    active={capabilities.engines.chromium}
                  />
                  <CapabilityBadge
                    label={
                      capabilities.engines.tesseract
                        ? `Tesseract OCR (${capabilities.engines.tesseractPersian ? 'FA+EN' : 'EN'})`
                        : 'Tesseract OCR (Not Installed)'
                    }
                    active={capabilities.engines.tesseract}
                  />
                </>
              ) : null}
            </div>
          </section>

          {errorMsg && (
            <div className="rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {errorMsg}
            </div>
          )}

          {/* Recent Projects Section */}
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h3 className="text-base font-semibold flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-[var(--ps-text-muted)]" />
                {t.dashboard.recentProjects}
                {projects.length > 0 && (
                  <span className="text-xs px-2 py-0.5 rounded-full bg-[var(--ps-surface-subtle)] text-[var(--ps-text-muted)]">
                    {formatNumberForLang(projects.length, lang)}
                  </span>
                )}
              </h3>

              {projects.length > 0 && (
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-[var(--ps-text-muted)] absolute top-1/2 -translate-y-1/2 start-3" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={t.dashboard.searchPlaceholder}
                    className="w-full h-9 ps-9 pe-3 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs outline-none focus:border-blue-500"
                  />
                </div>
              )}
            </div>

            {loading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((i) => (
                  <div
                    key={i}
                    className="h-60 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] animate-pulse"
                  />
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] py-16 px-6 text-center space-y-4">
                <div className="w-12 h-12 mx-auto rounded-xl bg-[var(--ps-surface-subtle)] flex items-center justify-center text-[var(--ps-text-muted)]">
                  <FileText className="w-6 h-6" />
                </div>
                <div className="space-y-1 max-w-md mx-auto">
                  <h4 className="text-sm font-semibold">{t.dashboard.emptyTitle}</h4>
                  <p className="text-xs text-[var(--ps-text-muted)] leading-relaxed">
                    {t.dashboard.emptyDesc}
                  </p>
                </div>
                <div className="flex items-center justify-center gap-2 pt-2">
                  <button
                    onClick={() => setModal('import', true)}
                    className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {t.dashboard.importDocument}
                  </button>
                  <button
                    onClick={() => void handleCreateBlank()}
                    className="h-9 px-4 rounded-lg border border-[var(--ps-border)] hover:bg-[var(--ps-surface-subtle)] text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <FilePlus2 className="w-3.5 h-3.5" />
                    {t.dashboard.newProject}
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {filtered.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => void handleOpenProject(item)}
                    className="group rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] hover:border-blue-500/60 hover:shadow-md transition-all overflow-hidden cursor-pointer flex flex-col"
                  >
                    {/* Thumbnail Area */}
                    <div className="h-40 bg-[var(--ps-surface-subtle)] relative flex items-center justify-center overflow-hidden border-b border-[var(--ps-border)]">
                      {item.thumbnailUrl ? (
                        <img
                          src={item.thumbnailUrl}
                          alt={item.name}
                          loading="lazy"
                          className="h-full w-auto max-w-full object-contain py-2 drop-shadow-xs"
                        />
                      ) : (
                        <div className="w-24 h-32 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-xs flex flex-col justify-start p-3 gap-1.5">
                          <div className="h-2 w-12 bg-slate-300 dark:bg-slate-600 rounded" />
                          <div className="h-1.5 w-full bg-slate-200 dark:bg-slate-700 rounded" />
                          <div className="h-1.5 w-4/5 bg-slate-200 dark:bg-slate-700 rounded" />
                          <div className="h-1.5 w-3/4 bg-slate-200 dark:bg-slate-700 rounded" />
                        </div>
                      )}
                      <span className="absolute top-2.5 end-2.5 text-[11px] px-2 py-0.5 rounded-md bg-slate-900/75 text-white font-medium">
                        {formatNumberForLang(item.pageCount, lang)} {t.dashboard.pagesCount}
                      </span>
                    </div>

                    {/* Metadata & Actions */}
                    <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                      <div className="space-y-1">
                        <h4 className="text-sm font-semibold truncate group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                          {item.name}
                        </h4>
                        <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                          {item.sourceFilename ? item.sourceFilename : formatDate(item.updatedAt)}
                        </p>
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-[var(--ps-border)] text-[11px] text-[var(--ps-text-muted)]">
                        <span>{formatDate(item.updatedAt)}</span>
                        <div className="flex items-center gap-1">
                          <button
                            onClick={(e) => void handleDuplicate(e, item)}
                            title={t.dashboard.duplicate}
                            className="p-1.5 rounded hover:bg-[var(--ps-surface-subtle)] hover:text-[var(--ps-text)] transition-colors cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={(e) => void handleDelete(e, item)}
                            title={t.dashboard.delete}
                            className="p-1.5 rounded hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
};

const CapabilityBadge: React.FC<{ label: string; active: boolean }> = ({ label, active }) => (
  <span className="inline-flex items-center gap-1.5">
    <CheckCircle2
      className={`w-3.5 h-3.5 ${
        active ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
      }`}
    />
    <span className={active ? 'text-[var(--ps-text)]' : 'text-[var(--ps-text-muted)]'}>
      {label}
    </span>
  </span>
);
