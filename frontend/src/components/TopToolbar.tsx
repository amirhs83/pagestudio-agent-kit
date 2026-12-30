import React, { useState } from 'react';
import {
  Check,
  ChevronDown,
  Download,
  Eye,
  EyeOff,
  FileArchive,
  Globe,
  Grid,
  Home,
  Layers,
  Loader2,
  Moon,
  Redo2,
  Ruler,
  Save,
  Settings,
  SlidersHorizontal,
  Sun,
  Undo2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getTranslations } from '../i18n/translations';
import { downloadProjectArchiveBlob } from '../services/api';
import { buildClientPagesStudioArchive } from '../services/indexedDb';
import { useEditorStore } from '../store/editorStore';
import { formatNumberForLang } from '../utils/documentHelpers';

interface TopToolbarProps {
  onFitPage: () => void;
  onFitWidth: () => void;
}

export const TopToolbar: React.FC<TopToolbarProps> = ({ onFitPage, onFitWidth }) => {
  const {
    lang,
    theme,
    project,
    activePageIndex,
    past,
    future,
    zoom,
    saveStatus,
    showRulers,
    showGrid,
    snapToGrid,
    showMargins,
    showSafeArea,
    showBleed,
    showObjectBounds,
    previewMode,
    compareOriginalOpacity,
    setLang,
    setTheme,
    closeProject,
    updateProjectMeta,
    undo,
    redo,
    setZoom,
    toggleViewOption,
    setCompareOriginalOpacity,
    setModal,
    saveNow,
  } = useEditorStore();
  const t = getTranslations(lang);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);

  if (!project) return null;

  const activePage = project.pages[activePageIndex];
  const hasOriginalPreview = Boolean(activePage?.sourcePreviewAssetId);

  const handleSaveArchive = async () => {
    setArchiving(true);
    try {
      await saveNow();
      let blob: Blob;
      try {
        blob = await downloadProjectArchiveBlob(project);
      } catch {
        blob = await buildClientPagesStudioArchive(project);
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.name || project.id}.pagesstudio`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setArchiving(false);
    }
  };

  return (
    <header className="h-12 px-3 border-b border-[var(--ps-border)] bg-[var(--ps-surface)] flex items-center justify-between gap-2 shrink-0 z-30 select-none">
      {/* Start section: Logo, Dashboard, Project Name, Save status */}
      <div className="flex items-center gap-2 min-w-0">
        <button
          onClick={async () => {
            await saveNow();
            closeProject();
          }}
          title={t.toolbar.backToDashboard}
          className="h-8 px-2 rounded-md hover:bg-[var(--ps-surface-subtle)] flex items-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer shrink-0"
        >
          <span className="w-6 h-6 rounded-md bg-blue-600 text-white flex items-center justify-center">
            <Layers className="w-3.5 h-3.5" />
          </span>
          <Home className="w-3.5 h-3.5 text-[var(--ps-text-muted)]" />
        </button>

        <div className="h-4 w-px bg-[var(--ps-border)]" />

        <input
          type="text"
          aria-label="Project name"
          value={project.name}
          onChange={(e) => updateProjectMeta({ name: e.target.value })}
          placeholder={t.toolbar.projectNamePlaceholder}
          className="h-8 px-2 rounded-md bg-transparent hover:bg-[var(--ps-surface-subtle)] focus:bg-[var(--ps-surface-subtle)] text-sm font-semibold outline-none w-36 sm:w-48 truncate transition-colors"
        />

        <span className="hidden md:inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-[var(--ps-surface-subtle)] text-[var(--ps-text-muted)] shrink-0">
          {saveStatus === 'saving' ? (
            <>
              <Loader2 className="w-3 h-3 animate-spin text-blue-500" />
              {t.toolbar.saving}
            </>
          ) : saveStatus === 'offline-saved' ? (
            <>
              <Check className="w-3 h-3 text-amber-500" />
              {t.toolbar.offlineSaved}
            </>
          ) : saveStatus === 'error' ? (
            <span className="text-red-500">{t.toolbar.saveError}</span>
          ) : (
            <>
              <Check className="w-3 h-3 text-emerald-500" />
              {t.toolbar.saved}
            </>
          )}
        </span>

        <button
          onClick={() => void saveNow()}
          title={t.toolbar.saveNow}
          className="h-8 w-8 rounded-md hover:bg-[var(--ps-surface-subtle)] flex items-center justify-center text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
        >
          <Save className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => void handleSaveArchive()}
          disabled={archiving}
          title={t.toolbar.saveArchive}
          className="h-8 w-8 rounded-md hover:bg-[var(--ps-surface-subtle)] flex items-center justify-center text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer disabled:opacity-50"
        >
          {archiving ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <FileArchive className="w-3.5 h-3.5" />
          )}
        </button>
      </div>

      {/* Center section: Undo/Redo, Zoom, View settings, Preview */}
      <div className="flex items-center gap-1">
        <button
          onClick={undo}
          disabled={past.length === 0}
          title={t.toolbar.undo}
          className="h-8 w-8 rounded-md hover:bg-[var(--ps-surface-subtle)] disabled:opacity-35 flex items-center justify-center cursor-pointer disabled:cursor-default"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          onClick={redo}
          disabled={future.length === 0}
          title={t.toolbar.redo}
          className="h-8 w-8 rounded-md hover:bg-[var(--ps-surface-subtle)] disabled:opacity-35 flex items-center justify-center cursor-pointer disabled:cursor-default"
        >
          <Redo2 className="w-4 h-4" />
        </button>

        <div className="h-4 w-px bg-[var(--ps-border)] mx-1" />

        {/* Zoom Controls */}
        <div className="relative flex items-center">
          <button
            onClick={() => setZoom(zoom - 0.1)}
            title={t.toolbar.zoomOut}
            className="h-8 w-7 rounded-s-md hover:bg-[var(--ps-surface-subtle)] flex items-center justify-center cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => {
              setZoomMenuOpen((v) => !v);
              setViewMenuOpen(false);
            }}
            className="h-8 px-2 hover:bg-[var(--ps-surface-subtle)] text-xs font-medium flex items-center gap-1 min-w-[60px] justify-center cursor-pointer"
          >
            <span>{formatNumberForLang(Math.round(zoom * 100), lang)}٪</span>
            <ChevronDown className="w-3 h-3 text-[var(--ps-text-muted)]" />
          </button>
          <button
            onClick={() => setZoom(zoom + 0.1)}
            title={t.toolbar.zoomIn}
            className="h-8 w-7 rounded-e-md hover:bg-[var(--ps-surface-subtle)] flex items-center justify-center cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>

          {zoomMenuOpen && (
            <div className="absolute top-10 start-0 w-44 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-lg p-1 z-50 text-xs">
              <button
                onClick={() => {
                  onFitPage();
                  setZoomMenuOpen(false);
                }}
                className="w-full text-start px-2.5 py-1.5 rounded hover:bg-[var(--ps-surface-subtle)] cursor-pointer"
              >
                {t.toolbar.fitPage}
              </button>
              <button
                onClick={() => {
                  onFitWidth();
                  setZoomMenuOpen(false);
                }}
                className="w-full text-start px-2.5 py-1.5 rounded hover:bg-[var(--ps-surface-subtle)] cursor-pointer"
              >
                {t.toolbar.fitWidth}
              </button>
              <button
                onClick={() => {
                  setZoom(1);
                  setZoomMenuOpen(false);
                }}
                className="w-full text-start px-2.5 py-1.5 rounded hover:bg-[var(--ps-surface-subtle)] cursor-pointer"
              >
                {t.toolbar.actualSize}
              </button>
              <div className="my-1 border-t border-[var(--ps-border)]" />
              {[0.5, 0.75, 1.0, 1.25, 1.5, 2.0].map((z) => (
                <button
                  key={z}
                  onClick={() => {
                    setZoom(z);
                    setZoomMenuOpen(false);
                  }}
                  className="w-full text-start px-2.5 py-1.5 rounded hover:bg-[var(--ps-surface-subtle)] flex items-center justify-between cursor-pointer"
                >
                  <span>{formatNumberForLang(Math.round(z * 100), lang)}٪</span>
                  {Math.abs(zoom - z) < 0.02 && <Check className="w-3 h-3 text-blue-500" />}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="h-4 w-px bg-[var(--ps-border)] mx-1" />

        {/* View Settings Dropdown */}
        <div className="relative">
          <button
            onClick={() => {
              setViewMenuOpen((v) => !v);
              setZoomMenuOpen(false);
            }}
            className={`h-8 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
              viewMenuOpen
                ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400'
                : 'hover:bg-[var(--ps-surface-subtle)]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">{t.toolbar.viewSettings}</span>
          </button>

          {viewMenuOpen && (
            <div className="absolute top-10 start-0 w-60 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-lg p-2 z-50 text-xs space-y-1">
              <ToggleRow
                icon={<Ruler className="w-3.5 h-3.5" />}
                label={t.toolbar.rulers}
                checked={showRulers}
                onChange={() => toggleViewOption('showRulers')}
              />
              <ToggleRow
                icon={<Grid className="w-3.5 h-3.5" />}
                label={t.toolbar.grid}
                checked={showGrid}
                onChange={() => toggleViewOption('showGrid')}
              />
              <ToggleRow
                label={t.toolbar.snapToGrid}
                checked={snapToGrid}
                onChange={() => toggleViewOption('snapToGrid')}
              />
              <div className="my-1 border-t border-[var(--ps-border)]" />
              <ToggleRow
                label={t.toolbar.margins}
                checked={showMargins}
                onChange={() => toggleViewOption('showMargins')}
              />
              <ToggleRow
                label={t.toolbar.safeArea}
                checked={showSafeArea}
                onChange={() => toggleViewOption('showSafeArea')}
              />
              <ToggleRow
                label={t.toolbar.bleedGuide}
                checked={showBleed}
                onChange={() => toggleViewOption('showBleed')}
              />
              <ToggleRow
                label={t.toolbar.objectBounds}
                checked={showObjectBounds}
                onChange={() => toggleViewOption('showObjectBounds')}
              />
              {hasOriginalPreview && (
                <>
                  <div className="my-1 border-t border-[var(--ps-border)]" />
                  <div className="px-2 py-1 space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span>{t.toolbar.compareOriginal}</span>
                      <span>{Math.round(compareOriginalOpacity * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={compareOriginalOpacity}
                      onChange={(e) => setCompareOriginalOpacity(Number(e.target.value))}
                      className="w-full accent-blue-600"
                    />
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Preview Mode */}
        <button
          onClick={() => toggleViewOption('previewMode')}
          className={`h-8 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
            previewMode
              ? 'bg-indigo-600 text-white'
              : 'hover:bg-[var(--ps-surface-subtle)]'
          }`}
        >
          {previewMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          <span className="hidden lg:inline">
            {previewMode ? t.toolbar.exitPreview : t.toolbar.previewMode}
          </span>
        </button>
      </div>

      {/* End section: Import, Export PDF, Settings, Lang, Theme */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          onClick={() => setModal('import', true)}
          className="h-8 px-2.5 rounded-md border border-[var(--ps-border)] hover:bg-[var(--ps-surface-subtle)] text-xs font-medium flex items-center gap-1.5 cursor-pointer"
        >
          <Upload className="w-3.5 h-3.5" />
          <span className="hidden md:inline">{t.toolbar.importDoc}</span>
        </button>

        <button
          onClick={() => setModal('export', true)}
          className="h-8 px-3 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium flex items-center gap-1.5 shadow-xs cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{t.toolbar.exportPdf}</span>
        </button>

        <button
          onClick={() => setModal('settings', true)}
          title={t.toolbar.projectSettings}
          className="h-8 w-8 rounded-md hover:bg-[var(--ps-surface-subtle)] flex items-center justify-center text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
        >
          <Settings className="w-4 h-4" />
        </button>

        <button
          onClick={() => setLang(lang === 'fa' ? 'en' : 'fa')}
          title={t.toolbar.switchLang}
          className="h-8 px-2 rounded-md hover:bg-[var(--ps-surface-subtle)] text-[11px] font-medium flex items-center gap-1 cursor-pointer"
        >
          <Globe className="w-3.5 h-3.5" />
          <span className="hidden xl:inline">{t.toolbar.switchLang}</span>
        </button>

        <button
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          title={theme === 'dark' ? t.toolbar.themeLight : t.toolbar.themeDark}
          className="h-8 w-8 rounded-md hover:bg-[var(--ps-surface-subtle)] flex items-center justify-center cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
        </button>
      </div>
    </header>
  );
};

const ToggleRow: React.FC<{
  icon?: React.ReactNode;
  label: string;
  checked: boolean;
  onChange: () => void;
}> = ({ icon, label, checked, onChange }) => (
  <button
    onClick={onChange}
    className="w-full px-2 py-1.5 rounded hover:bg-[var(--ps-surface-subtle)] flex items-center justify-between gap-2 cursor-pointer"
  >
    <span className="flex items-center gap-2">
      {icon}
      <span>{label}</span>
    </span>
    <span
      className={`w-7 h-4 rounded-full transition-colors relative ${
        checked ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-600'
      }`}
    >
      <span
        className={`w-3 h-3 rounded-full bg-white absolute top-0.5 transition-all ${
          checked ? 'start-3.5' : 'start-0.5'
        }`}
      />
    </span>
  </button>
);
