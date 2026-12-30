import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Copy,
  Eye,
  EyeOff,
  FilePlus,
  Group,
  Image as ImageIcon,
  Layers,
  Lock,
  Minus,
  Plus,
  Square,
  Trash2,
  Type,
  Ungroup,
  Unlock,
} from 'lucide-react';
import { getTranslations } from '../i18n/translations';
import { useEditorStore } from '../store/editorStore';
import type { PageElement, PageModel } from '../types/document';
import { computeValidationIssues, formatNumberForLang } from '../utils/documentHelpers';

type SidebarTab = 'pages' | 'layers' | 'issues';

export const LeftSidebar: React.FC = () => {
  const {
    lang,
    project,
    activePageIndex,
    selectedPageIndices,
    selectedElementIds,
    selectPage,
    addPage,
    duplicatePage,
    deletePages,
    reorderPages,
    selectElements,
    updateElement,
    deleteSelectedElements,
    duplicateSelectedElements,
    groupSelectedElements,
    ungroupSelectedElements,
    reorderElementLayer,
    moveSelectedElementsToPage,
  } = useEditorStore();
  const t = getTranslations(lang);

  const [tab, setTab] = useState<SidebarTab>('pages');
  const [dragFromIdx, setDragFromIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const issues = useMemo(() => computeValidationIssues(project), [project]);

  if (!project) return null;

  const activePage = project.pages[activePageIndex];
  const sortedLayers = activePage
    ? [...activePage.elements].sort((a, b) => b.zIndex - a.zIndex)
    : [];

  const selectedElements = activePage
    ? activePage.elements.filter((e) => selectedElementIds.includes(e.id))
    : [];
  const hasGroup = selectedElements.some((e) => Boolean(e.groupId));

  return (
    <aside className="w-60 xl:w-64 border-e border-[var(--ps-border)] bg-[var(--ps-surface)] flex flex-col shrink-0 select-none overflow-hidden">
      {/* Sidebar Tabs */}
      <div className="h-10 px-1.5 border-b border-[var(--ps-border)] flex items-center gap-1 shrink-0">
        <TabBtn
          active={tab === 'pages'}
          onClick={() => setTab('pages')}
          label={`${t.sidebar.pagesTab} (${formatNumberForLang(project.pages.length, lang)})`}
        />
        <TabBtn
          active={tab === 'layers'}
          onClick={() => setTab('layers')}
          label={t.sidebar.layersTab}
        />
        <TabBtn
          active={tab === 'issues'}
          onClick={() => setTab('issues')}
          label={t.sidebar.issuesTab}
          badge={issues.length}
        />
      </div>

      {/* PAGES TAB */}
      {tab === 'pages' && (
        <div className="flex-1 flex flex-col overflow-hidden">
          {selectedPageIndices.length > 1 && (
            <div className="px-3 py-1.5 bg-blue-50 dark:bg-blue-950/40 border-b border-[var(--ps-border)] flex items-center justify-between text-[11px]">
              <span className="font-medium text-blue-700 dark:text-blue-300">
                {formatNumberForLang(selectedPageIndices.length, lang)} {t.sidebar.selectedPages}
              </span>
              <button
                onClick={() => deletePages(selectedPageIndices)}
                disabled={selectedPageIndices.length >= project.pages.length}
                className="text-red-600 hover:underline disabled:opacity-40 cursor-pointer"
              >
                {t.sidebar.deletePage}
              </button>
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {project.pages.map((pg, idx) => {
              const isActive = idx === activePageIndex;
              const isSelected = selectedPageIndices.includes(idx);
              const isDropTarget = dragOverIdx === idx && dragFromIdx !== null && dragFromIdx !== idx;

              return (
                <div
                  key={pg.id}
                  draggable
                  onDragStart={() => setDragFromIdx(idx)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverIdx(idx);
                  }}
                  onDragLeave={() => setDragOverIdx(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragFromIdx !== null && dragFromIdx !== idx) {
                      reorderPages(dragFromIdx, idx);
                    }
                    setDragFromIdx(null);
                    setDragOverIdx(null);
                  }}
                  onDragEnd={() => {
                    setDragFromIdx(null);
                    setDragOverIdx(null);
                  }}
                  onClick={(e) => selectPage(idx, e.ctrlKey || e.metaKey || e.shiftKey)}
                  className={`group rounded-lg p-2 transition-all cursor-pointer border ${
                    isDropTarget ? 'border-t-4 border-t-blue-500' : ''
                  } ${
                    isActive
                      ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30 ring-1 ring-blue-500/30'
                      : isSelected
                      ? 'border-blue-300 bg-blue-50/30 dark:bg-blue-950/20'
                      : 'border-[var(--ps-border)] hover:border-slate-300 dark:hover:border-slate-600 bg-[var(--ps-surface-subtle)]/50'
                  }`}
                >
                  <LazyPageThumbnail page={pg} assets={project.assets} />

                  <div className="mt-2 flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${
                          isActive
                            ? 'bg-blue-600 text-white'
                            : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                        }`}
                      >
                        {formatNumberForLang(idx + 1, lang)}
                      </span>
                      <span className="text-[11px] text-[var(--ps-text-muted)] truncate">
                        {pg.preset} · {Math.round(pg.width)}×{Math.round(pg.height)}
                      </span>
                    </div>

                    <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          addPage(undefined, idx);
                        }}
                        title={t.sidebar.insertAfter}
                        className="p-1 rounded hover:bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                      >
                        <FilePlus className="w-3 h-3" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          duplicatePage(idx);
                        }}
                        title={t.sidebar.duplicatePage}
                        className="p-1 rounded hover:bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          deletePages([idx]);
                        }}
                        disabled={project.pages.length <= 1}
                        title={t.sidebar.deletePage}
                        className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-950/50 text-[var(--ps-text-muted)] hover:text-red-600 disabled:opacity-30 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="p-2.5 border-t border-[var(--ps-border)] space-y-1.5">
            <p className="text-[10px] text-center text-[var(--ps-text-muted)]">
              {t.sidebar.dragHint}
            </p>
            <button
              onClick={() => addPage()}
              className="w-full h-8 rounded-md bg-[var(--ps-surface-subtle)] hover:bg-blue-600 hover:text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {t.sidebar.addPage}
            </button>
          </div>
        </div>
      )}

      {/* LAYERS TAB */}
      {tab === 'layers' && (
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Layer Quick Action Toolbar */}
          {selectedElementIds.length > 0 && (
            <div className="p-2 border-b border-[var(--ps-border)] bg-[var(--ps-surface-subtle)]/60 space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-0.5">
                  <SmallIconBtn
                    title={t.sidebar.bringToFront}
                    onClick={() => reorderElementLayer(selectedElementIds[0], 'front')}
                    icon={<ArrowUpToLine className="w-3.5 h-3.5" />}
                  />
                  <SmallIconBtn
                    title={t.sidebar.bringForward}
                    onClick={() => reorderElementLayer(selectedElementIds[0], 'forward')}
                    icon={<ArrowUp className="w-3.5 h-3.5" />}
                  />
                  <SmallIconBtn
                    title={t.sidebar.sendBackward}
                    onClick={() => reorderElementLayer(selectedElementIds[0], 'backward')}
                    icon={<ArrowDown className="w-3.5 h-3.5" />}
                  />
                  <SmallIconBtn
                    title={t.sidebar.sendToBack}
                    onClick={() => reorderElementLayer(selectedElementIds[0], 'back')}
                    icon={<ArrowDownToLine className="w-3.5 h-3.5" />}
                  />
                </div>
                <div className="flex items-center gap-0.5">
                  {selectedElementIds.length >= 2 && (
                    <SmallIconBtn
                      title={t.sidebar.group}
                      onClick={groupSelectedElements}
                      icon={<Group className="w-3.5 h-3.5" />}
                    />
                  )}
                  {hasGroup && (
                    <SmallIconBtn
                      title={t.sidebar.ungroup}
                      onClick={ungroupSelectedElements}
                      icon={<Ungroup className="w-3.5 h-3.5" />}
                    />
                  )}
                  <SmallIconBtn
                    title={t.dashboard.duplicate}
                    onClick={duplicateSelectedElements}
                    icon={<Copy className="w-3.5 h-3.5" />}
                  />
                  <SmallIconBtn
                    title={t.dashboard.delete}
                    onClick={deleteSelectedElements}
                    danger
                    icon={<Trash2 className="w-3.5 h-3.5" />}
                  />
                </div>
              </div>

              {project.pages.length > 1 && (
                <div className="flex items-center gap-1.5 text-[11px]">
                  <span className="text-[var(--ps-text-muted)] shrink-0">
                    {t.sidebar.moveToPage}:
                  </span>
                  <select
                    value={activePageIndex}
                    onChange={(e) => moveSelectedElementsToPage(Number(e.target.value))}
                    className="flex-1 h-6 px-1.5 rounded border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[11px]"
                  >
                    {project.pages.map((p, i) => (
                      <option key={p.id} value={i}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
            {sortedLayers.length === 0 ? (
              <div className="py-12 text-center text-xs text-[var(--ps-text-muted)]">
                {t.sidebar.noLayers}
              </div>
            ) : (
              sortedLayers.map((el) => {
                const isSelected = selectedElementIds.includes(el.id);
                return (
                  <div
                    key={el.id}
                    onClick={(e) => selectElements([el.id], e.ctrlKey || e.metaKey || e.shiftKey)}
                    className={`group flex items-center gap-1.5 px-2 py-1.5 rounded-md text-xs cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-blue-600 text-white'
                        : 'hover:bg-[var(--ps-surface-subtle)]'
                    }`}
                  >
                    <LayerTypeIcon el={el} inverted={isSelected} />

                    <div className="flex-1 min-w-0">
                      {renamingId === el.id ? (
                        <input
                          autoFocus
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onBlur={() => {
                            if (renameValue.trim()) {
                              updateElement(el.id, { name: renameValue.trim() });
                            }
                            setRenamingId(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              if (renameValue.trim()) {
                                updateElement(el.id, { name: renameValue.trim() });
                              }
                              setRenamingId(null);
                            } else if (e.key === 'Escape') {
                              setRenamingId(null);
                            }
                          }}
                          onClick={(e) => e.stopPropagation()}
                          className="w-full px-1 py-0.5 rounded bg-white text-slate-900 text-xs outline-none"
                        />
                      ) : (
                        <div
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setRenamingId(el.id);
                            setRenameValue(el.name);
                          }}
                          className="truncate font-medium"
                        >
                          {el.name}
                        </div>
                      )}
                      <div className="flex items-center gap-1 mt-0.5">
                        {el.type === 'background' && (
                          <span
                            className={`text-[9px] px-1 rounded ${
                              isSelected
                                ? 'bg-white/20 text-white'
                                : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {t.sidebar.flattenedBadge}
                          </span>
                        )}
                        {el.type === 'text' && el.overflowDetected && (
                          <span className="text-[9px] px-1 rounded bg-red-500/20 text-red-600 dark:text-red-300">
                            {t.sidebar.overflowBadge}
                          </span>
                        )}
                        {el.sourceMeta?.needsReview && el.sourceMeta.origin === 'ocr' && (
                          <span className="text-[9px] px-1 rounded bg-amber-500/20 text-amber-700 dark:text-amber-300">
                            {t.sidebar.ocrBadge}
                          </span>
                        )}
                        {el.groupId && (
                          <span
                            className={`text-[9px] px-1 rounded ${
                              isSelected ? 'bg-white/20' : 'bg-indigo-500/15 text-indigo-600'
                            }`}
                          >
                            G
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        updateElement(el.id, { visible: !el.visible });
                      }}
                      title={el.visible ? t.sidebar.hide : t.sidebar.show}
                      className={`p-1 rounded cursor-pointer ${
                        isSelected
                          ? 'hover:bg-white/20'
                          : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      {el.visible ? (
                        <Eye className="w-3 h-3" />
                      ) : (
                        <EyeOff className="w-3 h-3 opacity-50" />
                      )}
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        updateElement(el.id, { locked: !el.locked });
                      }}
                      title={el.locked ? t.sidebar.unlock : t.sidebar.lock}
                      className={`p-1 rounded cursor-pointer ${
                        isSelected
                          ? 'hover:bg-white/20'
                          : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      {el.locked ? (
                        <Lock className="w-3 h-3 text-amber-400" />
                      ) : (
                        <Unlock className="w-3 h-3 opacity-40 group-hover:opacity-100" />
                      )}
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* VALIDATION ISSUES TAB */}
      {tab === 'issues' && (
        <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
          {issues.length === 0 ? (
            <div className="py-12 text-center text-xs text-emerald-600 dark:text-emerald-400">
              {t.sidebar.noIssues}
            </div>
          ) : (
            issues.map((iss) => (
              <button
                key={iss.id}
                onClick={() => {
                  selectPage(iss.pageIndex);
                  if (iss.elementId) {
                    setTimeout(() => selectElements([iss.elementId!]), 10);
                  }
                }}
                className={`w-full text-start p-2.5 rounded-lg border text-xs space-y-1 transition-colors cursor-pointer ${
                  iss.severity === 'error'
                    ? 'border-red-300 dark:border-red-800 bg-red-50/70 dark:bg-red-950/30 text-red-800 dark:text-red-200'
                    : iss.severity === 'warning'
                    ? 'border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200'
                    : 'border-blue-200 dark:border-blue-900 bg-blue-50/60 dark:bg-blue-950/30 text-blue-800 dark:text-blue-200'
                }`}
              >
                <div className="flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">
                    {lang === 'fa' ? iss.messageFa : iss.messageEn}
                  </span>
                </div>
              </button>
            ))
          )}
        </div>
      )}
    </aside>
  );
};

/** Performant IntersectionObserver lazy mini-page thumbnail renderer for large multi-page documents. */
const LazyPageThumbnail: React.FC<{
  page: PageModel;
  assets: Record<string, { url: string }>;
}> = ({ page, assets }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const node = hostRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: '180px' }
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, []);

  const aspect = page.width / Math.max(1, page.height);
  const thumbW = aspect > 1 ? 184 : Math.min(140, Math.round(170 * aspect));
  const thumbH = Math.round(thumbW / aspect);

  return (
    <div
      ref={hostRef}
      style={{ width: thumbW, height: thumbH, backgroundColor: page.backgroundColor }}
      className="mx-auto rounded-xs border border-slate-200 dark:border-slate-700 shadow-xs relative overflow-hidden"
    >
      {visible &&
        [...page.elements]
          .filter((e) => e.visible)
          .sort((a, b) => a.zIndex - b.zIndex)
          .map((el) => {
            const leftPct = (el.x / page.width) * 100;
            const topPct = (el.y / page.height) * 100;
            const wPct = (el.width / page.width) * 100;
            const hPct = (el.height / page.height) * 100;
            const baseStyle: React.CSSProperties = {
              position: 'absolute',
              left: `${leftPct}%`,
              top: `${topPct}%`,
              width: `${wPct}%`,
              height: `${hPct}%`,
              opacity: el.opacity,
            };
            if (el.type === 'background' || el.type === 'image' || el.type === 'image-region') {
              const url = assets[el.assetId]?.url;
              return url ? (
                <img
                  key={el.id}
                  src={url}
                  alt=""
                  loading="lazy"
                  style={{ ...baseStyle, objectFit: el.type === 'background' ? 'fill' : el.fit }}
                />
              ) : null;
            }
            if (el.type === 'shape') {
              return (
                <div
                  key={el.id}
                  style={{
                    ...baseStyle,
                    backgroundColor: el.fillColor,
                    border: el.strokeWidth > 0 ? `0.5px solid ${el.strokeColor}` : undefined,
                    borderRadius: el.shapeKind === 'ellipse' ? '50%' : undefined,
                  }}
                />
              );
            }
            if (el.type === 'line') {
              return (
                <div
                  key={el.id}
                  style={{
                    ...baseStyle,
                    borderTop: `1px solid ${el.strokeColor}`,
                  }}
                />
              );
            }
            if (el.type === 'text') {
              return (
                <div
                  key={el.id}
                  dir={el.style.direction}
                  style={{
                    ...baseStyle,
                    fontSize: `${Math.max(2.5, (el.style.fontSize / 210) * thumbW * 0.45)}px`,
                    fontWeight: el.style.fontWeight,
                    color: el.style.color,
                    textAlign: el.style.textAlign,
                    lineHeight: 1.2,
                    overflow: 'hidden',
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {el.content.slice(0, 120)}
                </div>
              );
            }
            return null;
          })}
    </div>
  );
};

const TabBtn: React.FC<{
  active: boolean;
  onClick: () => void;
  label: string;
  badge?: number;
}> = ({ active, onClick, label, badge }) => (
  <button
    onClick={onClick}
    className={`flex-1 h-7 rounded text-[11px] font-medium flex items-center justify-center gap-1 transition-colors cursor-pointer ${
      active
        ? 'bg-[var(--ps-surface-subtle)] text-[var(--ps-text)] font-semibold'
        : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
    }`}
  >
    <span className="truncate">{label}</span>
    {badge !== undefined && badge > 0 && (
      <span className="px-1 min-w-[16px] h-4 rounded-full bg-amber-500 text-white text-[10px] flex items-center justify-center">
        {badge}
      </span>
    )}
  </button>
);

const SmallIconBtn: React.FC<{
  icon: React.ReactNode;
  title: string;
  onClick: () => void;
  danger?: boolean;
}> = ({ icon, title, onClick, danger }) => (
  <button
    onClick={onClick}
    title={title}
    className={`h-6 w-6 rounded flex items-center justify-center cursor-pointer transition-colors ${
      danger
        ? 'hover:bg-red-100 dark:hover:bg-red-950/60 text-red-600'
        : 'hover:bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
    }`}
  >
    {icon}
  </button>
);

const LayerTypeIcon: React.FC<{ el: PageElement; inverted: boolean }> = ({ el, inverted }) => {
  const cls = `w-3.5 h-3.5 shrink-0 ${inverted ? 'text-white' : 'text-[var(--ps-text-muted)]'}`;
  if (el.type === 'text') return <Type className={cls} />;
  if (el.type === 'image' || el.type === 'image-region') return <ImageIcon className={cls} />;
  if (el.type === 'line') return <Minus className={cls} />;
  if (el.type === 'background') return <Layers className={cls} />;
  return <Square className={cls} />;
};
