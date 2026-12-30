import React, { useMemo } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { getTranslations } from '../i18n/translations';
import { useEditorStore } from '../store/editorStore';
import { computeValidationIssues, formatNumberForLang } from '../utils/documentHelpers';

export const StatusBar: React.FC = () => {
  const { lang, project, activePageIndex, zoom, saveStatus, selectedElementIds } = useEditorStore();
  const t = getTranslations(lang);

  const issues = useMemo(() => computeValidationIssues(project), [project]);

  if (!project) return null;
  const page = project.pages[activePageIndex];
  if (!page) return null;

  const errorCount = issues.filter((i) => i.severity === 'error').length;

  return (
    <footer className="h-7 px-3 border-t border-[var(--ps-border)] bg-[var(--ps-surface)] text-[11px] text-[var(--ps-text-muted)] flex items-center justify-between gap-4 shrink-0 select-none">
      <div className="flex items-center gap-3">
        <span className="font-medium text-[var(--ps-text)]">
          {t.statusBar.page} {formatNumberForLang(activePageIndex + 1, lang)} {t.statusBar.of}{' '}
          {formatNumberForLang(project.pages.length, lang)}
        </span>
        <span className="text-[var(--ps-border)]">|</span>
        <span>
          {t.statusBar.dimensions}: {page.preset} ({formatNumberForLang(Math.round(page.width), lang)} ×{' '}
          {formatNumberForLang(Math.round(page.height), lang)} mm)
        </span>
        {selectedElementIds.length > 0 && (
          <>
            <span className="text-[var(--ps-border)]">|</span>
            <span>
              {formatNumberForLang(selectedElementIds.length, lang)}{' '}
              {lang === 'fa' ? 'عنصر انتخاب‌شده' : 'selected'}
            </span>
          </>
        )}
      </div>

      <div className="flex items-center gap-3">
        <span
          className={`inline-flex items-center gap-1 ${
            errorCount > 0
              ? 'text-red-600 dark:text-red-400 font-medium'
              : issues.length > 0
              ? 'text-amber-600 dark:text-amber-400'
              : 'text-emerald-600 dark:text-emerald-400'
          }`}
        >
          {issues.length > 0 ? (
            <>
              <AlertTriangle className="w-3 h-3" />
              {formatNumberForLang(issues.length, lang)} {t.statusBar.warnings}
            </>
          ) : (
            <>
              <CheckCircle2 className="w-3 h-3" />
              {t.statusBar.allClear}
            </>
          )}
        </span>

        <span className="text-[var(--ps-border)]">|</span>
        <span>
          {t.statusBar.zoom}: {formatNumberForLang(Math.round(zoom * 100), lang)}٪
        </span>

        <span className="text-[var(--ps-border)]">|</span>
        <span>
          {saveStatus === 'saving'
            ? t.toolbar.saving
            : saveStatus === 'offline-saved'
            ? t.toolbar.offlineSaved
            : t.toolbar.saved}
        </span>
      </div>
    </footer>
  );
};
