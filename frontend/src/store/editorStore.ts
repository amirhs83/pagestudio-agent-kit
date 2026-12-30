import { create } from 'zustand';
import { saveBackendProject } from '../services/api';
import { saveProjectToIndexedDb } from '../services/indexedDb';
import type {
  AssetRecord,
  EditorTool,
  EnvironmentCapabilities,
  FontRecord,
  LanguageCode,
  PageElement,
  PageModel,
  PaperPreset,
  ProjectDocument,
  SaveStatus,
  ThemeMode,
} from '../types/document';
import {
  createBlankPage,
  registerProjectFontsInBrowser,
  toPersianDigits,
  uid,
} from '../utils/documentHelpers';

const MAX_HISTORY = 80;

function cloneProject(project: ProjectDocument): ProjectDocument {
  return structuredClone(project);
}

interface EditorState {
  // App-level UI preferences
  lang: LanguageCode;
  theme: ThemeMode;
  capabilities: EnvironmentCapabilities | null;
  backendOnline: boolean;

  // Active project & selection
  project: ProjectDocument | null;
  activePageIndex: number;
  selectedPageIndices: number[];
  selectedElementIds: string[];
  editingTextId: string | null;
  tool: EditorTool;
  clipboard: PageElement[];

  // View & canvas settings
  zoom: number;
  showRulers: boolean;
  showGrid: boolean;
  snapToGrid: boolean;
  gridSizeMm: number;
  showMargins: boolean;
  showSafeArea: boolean;
  showBleed: boolean;
  showObjectBounds: boolean;
  previewMode: boolean;
  compareOriginalOpacity: number;

  // Undo/Redo & Persistence
  past: ProjectDocument[];
  future: ProjectDocument[];
  saveStatus: SaveStatus;
  lastSavedAt: string | null;
  dirty: boolean;

  // Modals
  importModalOpen: boolean;
  exportModalOpen: boolean;
  settingsModalOpen: boolean;

  // Actions
  setLang: (lang: LanguageCode) => void;
  setTheme: (theme: ThemeMode) => void;
  setCapabilities: (caps: EnvironmentCapabilities | null, online: boolean) => void;
  setModal: (modal: 'import' | 'export' | 'settings', open: boolean) => void;

  openProject: (project: ProjectDocument) => void;
  closeProject: () => void;
  updateProjectMeta: (patch: Partial<Pick<ProjectDocument, 'name' | 'description' | 'defaultLanguage'>>) => void;

  // History
  checkpoint: () => void;
  undo: () => void;
  redo: () => void;

  // View controls
  setTool: (tool: EditorTool) => void;
  setZoom: (zoom: number) => void;
  toggleViewOption: (
    key:
      | 'showRulers'
      | 'showGrid'
      | 'snapToGrid'
      | 'showMargins'
      | 'showSafeArea'
      | 'showBleed'
      | 'showObjectBounds'
      | 'previewMode'
  ) => void;
  setCompareOriginalOpacity: (val: number) => void;

  // Page management
  selectPage: (index: number, multi?: boolean) => void;
  addPage: (preset?: PaperPreset, insertAfterIndex?: number) => void;
  duplicatePage: (index: number) => void;
  deletePages: (indices: number[]) => void;
  reorderPages: (fromIndex: number, toIndex: number) => void;
  updatePage: (pageIndex: number, patch: Partial<PageModel>, recordHistory?: boolean) => void;

  // Element management
  selectElements: (ids: string[], append?: boolean) => void;
  selectAllElements: () => void;
  clearSelection: () => void;
  setEditingTextId: (id: string | null) => void;
  addElement: (element: PageElement, recordHistory?: boolean) => void;
  updateElement: (
    elementId: string,
    updater: Partial<PageElement> | ((el: PageElement) => PageElement),
    recordHistory?: boolean
  ) => void;
  updateElementsBatch: (
    updates: Array<{ id: string; patch: Partial<PageElement> }>,
    recordHistory?: boolean
  ) => void;
  deleteSelectedElements: () => void;
  duplicateSelectedElements: () => void;
  copySelectedElements: () => void;
  cutSelectedElements: () => void;
  pasteElements: () => void;
  groupSelectedElements: () => void;
  ungroupSelectedElements: () => void;
  reorderElementLayer: (
    elementId: string,
    action: 'front' | 'back' | 'forward' | 'backward'
  ) => void;
  alignSelectedElements: (
    mode: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'
  ) => void;
  distributeSelectedElements: (axis: 'horizontal' | 'vertical') => void;
  moveSelectedElementsToPage: (targetPageIndex: number) => void;

  // Assets & Fonts
  registerAsset: (asset: AssetRecord) => void;
  registerFont: (font: FontRecord, asset?: AssetRecord) => void;

  // Persistence
  saveNow: () => Promise<void>;
}

let autosaveTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleAutosave(getState: () => EditorState) {
  if (autosaveTimer) clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    void getState().saveNow();
  }, 1200);
}

function getInitialPref<T extends string>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return (v as T) || fallback;
  } catch {
    return fallback;
  }
}

export const useEditorStore = create<EditorState>((set, get) => ({
  lang: getInitialPref<LanguageCode>('pagestudio_lang', 'fa'),
  theme: getInitialPref<ThemeMode>('pagestudio_theme', 'light'),
  capabilities: null,
  backendOnline: true,

  project: null,
  activePageIndex: 0,
  selectedPageIndices: [0],
  selectedElementIds: [],
  editingTextId: null,
  tool: 'select',
  clipboard: [],

  zoom: 0.82,
  showRulers: true,
  showGrid: false,
  snapToGrid: true,
  gridSizeMm: 5,
  showMargins: true,
  showSafeArea: false,
  showBleed: false,
  showObjectBounds: false,
  previewMode: false,
  compareOriginalOpacity: 0,

  past: [],
  future: [],
  saveStatus: 'idle',
  lastSavedAt: null,
  dirty: false,

  importModalOpen: false,
  exportModalOpen: false,
  settingsModalOpen: false,

  setLang: (lang) => {
    try {
      localStorage.setItem('pagestudio_lang', lang);
    } catch {
      /* ignore */
    }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
      document.documentElement.dir = lang === 'fa' ? 'rtl' : 'ltr';
    }
    set({ lang });
  },

  setTheme: (theme) => {
    try {
      localStorage.setItem('pagestudio_theme', theme);
    } catch {
      /* ignore */
    }
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', theme === 'dark');
    }
    set({ theme });
  },

  setCapabilities: (capabilities, backendOnline) => set({ capabilities, backendOnline }),

  setModal: (modal, open) => {
    if (modal === 'import') set({ importModalOpen: open });
    if (modal === 'export') set({ exportModalOpen: open });
    if (modal === 'settings') set({ settingsModalOpen: open });
  },

  openProject: (project) => {
    void registerProjectFontsInBrowser(project);
    void saveProjectToIndexedDb(project);
    set({
      project: cloneProject(project),
      activePageIndex: 0,
      selectedPageIndices: [0],
      selectedElementIds: [],
      editingTextId: null,
      past: [],
      future: [],
      saveStatus: 'saved',
      lastSavedAt: project.updatedAt,
      dirty: false,
      previewMode: false,
      compareOriginalOpacity: 0,
      tool: 'select',
    });
  },

  closeProject: () => {
    if (autosaveTimer) clearTimeout(autosaveTimer);
    set({
      project: null,
      activePageIndex: 0,
      selectedPageIndices: [],
      selectedElementIds: [],
      editingTextId: null,
      past: [],
      future: [],
      dirty: false,
    });
  },

  updateProjectMeta: (patch) => {
    const { project } = get();
    if (!project) return;
    get().checkpoint();
    const updated: ProjectDocument = {
      ...project,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    set({ project: updated, dirty: true });
    scheduleAutosave(get);
  },

  checkpoint: () => {
    const { project, past } = get();
    if (!project) return;
    const nextPast = [...past.slice(-(MAX_HISTORY - 1)), cloneProject(project)];
    set({ past: nextPast, future: [] });
  },

  undo: () => {
    const { past, project, future } = get();
    if (!project || past.length === 0) return;
    const prev = past[past.length - 1];
    const nextPast = past.slice(0, -1);
    const nextFuture = [cloneProject(project), ...future.slice(0, MAX_HISTORY - 1)];
    const safePage = Math.min(get().activePageIndex, Math.max(0, prev.pages.length - 1));
    set({
      project: prev,
      past: nextPast,
      future: nextFuture,
      activePageIndex: safePage,
      selectedPageIndices: [safePage],
      selectedElementIds: [],
      editingTextId: null,
      dirty: true,
    });
    scheduleAutosave(get);
  },

  redo: () => {
    const { future, project, past } = get();
    if (!project || future.length === 0) return;
    const next = future[0];
    const nextFuture = future.slice(1);
    const nextPast = [...past.slice(-(MAX_HISTORY - 1)), cloneProject(project)];
    const safePage = Math.min(get().activePageIndex, Math.max(0, next.pages.length - 1));
    set({
      project: next,
      past: nextPast,
      future: nextFuture,
      activePageIndex: safePage,
      selectedPageIndices: [safePage],
      selectedElementIds: [],
      editingTextId: null,
      dirty: true,
    });
    scheduleAutosave(get);
  },

  setTool: (tool) => set({ tool, editingTextId: null }),
  setZoom: (zoom) => set({ zoom: Math.max(0.2, Math.min(3.0, Math.round(zoom * 100) / 100)) }),

  toggleViewOption: (key) => set((state) => ({ [key]: !state[key] })),
  setCompareOriginalOpacity: (val) =>
    set({ compareOriginalOpacity: Math.max(0, Math.min(1, val)) }),

  selectPage: (index, multi = false) => {
    const { project, selectedPageIndices } = get();
    if (!project) return;
    const clamped = Math.max(0, Math.min(project.pages.length - 1, index));
    if (multi) {
      const exists = selectedPageIndices.includes(clamped);
      const nextSel = exists
        ? selectedPageIndices.length > 1
          ? selectedPageIndices.filter((i) => i !== clamped)
          : selectedPageIndices
        : [...selectedPageIndices, clamped].sort((a, b) => a - b);
      set({
        activePageIndex: clamped,
        selectedPageIndices: nextSel,
        selectedElementIds: [],
        editingTextId: null,
      });
    } else {
      set({
        activePageIndex: clamped,
        selectedPageIndices: [clamped],
        selectedElementIds: [],
        editingTextId: null,
      });
    }
  },

  addPage: (preset, insertAfterIndex) => {
    const { project, activePageIndex, lang } = get();
    if (!project) return;
    get().checkpoint();
    const refPage = project.pages[activePageIndex];
    const insertAt =
      insertAfterIndex !== undefined ? insertAfterIndex + 1 : project.pages.length;
    const newPg = createBlankPage(
      insertAt,
      preset ?? refPage?.preset ?? 'A4',
      refPage?.orientation ?? 'portrait',
      lang
    );
    if (refPage && !preset) {
      newPg.width = refPage.width;
      newPg.height = refPage.height;
      newPg.margins = { ...refPage.margins };
    }
    const pages = [...project.pages];
    pages.splice(insertAt, 0, newPg);
    const reindexed = pages.map((p, idx) => ({ ...p, index: idx }));
    set({
      project: { ...project, pages: reindexed, updatedAt: new Date().toISOString() },
      activePageIndex: insertAt,
      selectedPageIndices: [insertAt],
      selectedElementIds: [],
      editingTextId: null,
      dirty: true,
    });
    scheduleAutosave(get);
  },

  duplicatePage: (index) => {
    const { project, lang } = get();
    if (!project || !project.pages[index]) return;
    get().checkpoint();
    const orig = project.pages[index];
    const newPageId = uid('page');
    const copy: PageModel = {
      ...structuredClone(orig),
      id: newPageId,
      name:
        lang === 'fa'
          ? `${orig.name} (کپی)`
          : `${orig.name} (Copy)`,
      elements: orig.elements.map((el) => ({
        ...structuredClone(el),
        id: uid('el'),
        pageId: newPageId,
      })),
    };
    const pages = [...project.pages];
    pages.splice(index + 1, 0, copy);
    const reindexed = pages.map((p, i) => ({ ...p, index: i }));
    set({
      project: { ...project, pages: reindexed, updatedAt: new Date().toISOString() },
      activePageIndex: index + 1,
      selectedPageIndices: [index + 1],
      selectedElementIds: [],
      dirty: true,
    });
    scheduleAutosave(get);
  },

  deletePages: (indices) => {
    const { project, activePageIndex } = get();
    if (!project || project.pages.length <= 1) return;
    const toDelete = new Set(indices);
    const remaining = project.pages.filter((_, i) => !toDelete.has(i));
    if (remaining.length === 0) return;
    get().checkpoint();
    const reindexed = remaining.map((p, i) => ({ ...p, index: i }));
    const nextActive = Math.min(activePageIndex, reindexed.length - 1);
    set({
      project: { ...project, pages: reindexed, updatedAt: new Date().toISOString() },
      activePageIndex: nextActive,
      selectedPageIndices: [nextActive],
      selectedElementIds: [],
      editingTextId: null,
      dirty: true,
    });
    scheduleAutosave(get);
  },

  reorderPages: (fromIndex, toIndex) => {
    const { project } = get();
    if (!project || fromIndex === toIndex) return;
    if (fromIndex < 0 || toIndex < 0 || fromIndex >= project.pages.length || toIndex >= project.pages.length)
      return;
    get().checkpoint();
    const pages = [...project.pages];
    const [moved] = pages.splice(fromIndex, 1);
    pages.splice(toIndex, 0, moved);
    const reindexed = pages.map((p, i) => ({ ...p, index: i }));
    set({
      project: { ...project, pages: reindexed, updatedAt: new Date().toISOString() },
      activePageIndex: toIndex,
      selectedPageIndices: [toIndex],
      dirty: true,
    });
    scheduleAutosave(get);
  },

  updatePage: (pageIndex, patch, recordHistory = true) => {
    const { project } = get();
    if (!project || !project.pages[pageIndex]) return;
    if (recordHistory) get().checkpoint();
    const pages = project.pages.map((pg, i) =>
      i === pageIndex ? { ...pg, ...patch } : pg
    );
    set({
      project: { ...project, pages, updatedAt: new Date().toISOString() },
      dirty: true,
    });
    scheduleAutosave(get);
  },

  selectElements: (ids, append = false) => {
    const { project, activePageIndex, selectedElementIds } = get();
    const page = project?.pages[activePageIndex];
    // Expand group members automatically when selecting a grouped element
    const expanded = new Set<string>(append ? selectedElementIds : []);
    for (const id of ids) {
      if (append && selectedElementIds.includes(id)) {
        expanded.delete(id);
        continue;
      }
      expanded.add(id);
      const el = page?.elements.find((e) => e.id === id);
      if (el?.groupId && page) {
        page.elements
          .filter((peer) => peer.groupId === el.groupId)
          .forEach((peer) => expanded.add(peer.id));
      }
    }
    set({
      selectedElementIds: Array.from(expanded),
      editingTextId: null,
    });
  },

  selectAllElements: () => {
    const { project, activePageIndex } = get();
    const page = project?.pages[activePageIndex];
    if (!page) return;
    const ids = page.elements
      .filter((e) => e.visible && !e.locked && e.type !== 'background')
      .map((e) => e.id);
    set({ selectedElementIds: ids, editingTextId: null });
  },

  clearSelection: () => set({ selectedElementIds: [], editingTextId: null }),
  setEditingTextId: (id) => set({ editingTextId: id }),

  addElement: (element, recordHistory = true) => {
    const { project, activePageIndex } = get();
    if (!project || !project.pages[activePageIndex]) return;
    if (recordHistory) get().checkpoint();
    const page = project.pages[activePageIndex];
    const maxZ = page.elements.reduce((m, e) => Math.max(m, e.zIndex), 10);
    const elWithZ: PageElement = {
      ...element,
      pageId: page.id,
      zIndex: element.type === 'background' ? 0 : Math.max(element.zIndex, maxZ + 1),
    };
    const pages = project.pages.map((pg, i) =>
      i === activePageIndex
        ? { ...pg, elements: [...pg.elements, elWithZ] }
        : pg
    );
    set({
      project: { ...project, pages, updatedAt: new Date().toISOString() },
      selectedElementIds: [elWithZ.id],
      tool: 'select',
      dirty: true,
    });
    scheduleAutosave(get);
  },

  updateElement: (elementId, updater, recordHistory = true) => {
    const { project, activePageIndex } = get();
    if (!project || !project.pages[activePageIndex]) return;
    if (recordHistory) get().checkpoint();
    const pages = project.pages.map((pg, i) => {
      if (i !== activePageIndex) return pg;
      return {
        ...pg,
        elements: pg.elements.map((el) => {
          if (el.id !== elementId) return el;
          return typeof updater === 'function'
            ? updater(el)
            : ({ ...el, ...updater } as PageElement);
        }),
      };
    });
    set({
      project: { ...project, pages, updatedAt: new Date().toISOString() },
      dirty: true,
    });
    scheduleAutosave(get);
  },

  updateElementsBatch: (updates, recordHistory = true) => {
    const { project, activePageIndex } = get();
    if (!project || !project.pages[activePageIndex] || updates.length === 0) return;
    if (recordHistory) get().checkpoint();
    const map = new Map(updates.map((u) => [u.id, u.patch]));
    const pages = project.pages.map((pg, i) => {
      if (i !== activePageIndex) return pg;
      return {
        ...pg,
        elements: pg.elements.map((el) => {
          const p = map.get(el.id);
          return p ? ({ ...el, ...p } as PageElement) : el;
        }),
      };
    });
    set({
      project: { ...project, pages, updatedAt: new Date().toISOString() },
      dirty: true,
    });
    scheduleAutosave(get);
  },

  deleteSelectedElements: () => {
    const { project, activePageIndex, selectedElementIds } = get();
    if (!project || selectedElementIds.length === 0) return;
    const sel = new Set(selectedElementIds);
    const page = project.pages[activePageIndex];
    if (!page) return;
    const deletable = page.elements.filter((e) => sel.has(e.id) && !e.locked);
    if (deletable.length === 0) return;
    const delIds = new Set(deletable.map((e) => e.id));
    get().checkpoint();
    const pages = project.pages.map((pg, i) =>
      i === activePageIndex
        ? { ...pg, elements: pg.elements.filter((e) => !delIds.has(e.id)) }
        : pg
    );
    set({
      project: { ...project, pages, updatedAt: new Date().toISOString() },
      selectedElementIds: [],
      editingTextId: null,
      dirty: true,
    });
    scheduleAutosave(get);
  },

  duplicateSelectedElements: () => {
    const { project, activePageIndex, selectedElementIds } = get();
    if (!project || selectedElementIds.length === 0) return;
    const page = project.pages[activePageIndex];
    if (!page) return;
    const targets = page.elements.filter((e) => selectedElementIds.includes(e.id));
    if (targets.length === 0) return;
    get().checkpoint();
    let maxZ = page.elements.reduce((m, e) => Math.max(m, e.zIndex), 10);
    const copies: PageElement[] = targets.map((el) => {
      maxZ += 1;
      return {
        ...structuredClone(el),
        id: uid('el'),
        name: `${el.name} (کپی)`,
        x: Math.round((el.x + 6) * 100) / 100,
        y: Math.round((el.y + 6) * 100) / 100,
        zIndex: maxZ,
        locked: false,
        groupId: null,
      };
    });
    const pages = project.pages.map((pg, i) =>
      i === activePageIndex ? { ...pg, elements: [...pg.elements, ...copies] } : pg
    );
    set({
      project: { ...project, pages, updatedAt: new Date().toISOString() },
      selectedElementIds: copies.map((c) => c.id),
      dirty: true,
    });
    scheduleAutosave(get);
  },

  copySelectedElements: () => {
    const { project, activePageIndex, selectedElementIds } = get();
    const page = project?.pages[activePageIndex];
    if (!page || selectedElementIds.length === 0) return;
    const copied = page.elements
      .filter((e) => selectedElementIds.includes(e.id))
      .map((e) => structuredClone(e));
    set({ clipboard: copied });
  },

  cutSelectedElements: () => {
    get().copySelectedElements();
    get().deleteSelectedElements();
  },

  pasteElements: () => {
    const { project, activePageIndex, clipboard } = get();
    const page = project?.pages[activePageIndex];
    if (!project || !page || clipboard.length === 0) return;
    get().checkpoint();
    let maxZ = page.elements.reduce((m, e) => Math.max(m, e.zIndex), 10);
    const pasted: PageElement[] = clipboard.map((el) => {
      maxZ += 1;
      return {
        ...structuredClone(el),
        id: uid('el'),
        pageId: page.id,
        x: Math.min(page.width - 10, Math.round((el.x + 5) * 100) / 100),
        y: Math.min(page.height - 10, Math.round((el.y + 5) * 100) / 100),
        zIndex: maxZ,
        locked: false,
      };
    });
    const pages = project.pages.map((pg, i) =>
      i === activePageIndex ? { ...pg, elements: [...pg.elements, ...pasted] } : pg
    );
    set({
      project: { ...project, pages, updatedAt: new Date().toISOString() },
      selectedElementIds: pasted.map((p) => p.id),
      dirty: true,
    });
    scheduleAutosave(get);
  },

  groupSelectedElements: () => {
    const { selectedElementIds } = get();
    if (selectedElementIds.length < 2) return;
    const gid = uid('grp');
    get().updateElementsBatch(
      selectedElementIds.map((id) => ({ id, patch: { groupId: gid } })),
      true
    );
  },

  ungroupSelectedElements: () => {
    const { selectedElementIds } = get();
    if (selectedElementIds.length === 0) return;
    get().updateElementsBatch(
      selectedElementIds.map((id) => ({ id, patch: { groupId: null } })),
      true
    );
  },

  reorderElementLayer: (elementId, action) => {
    const { project, activePageIndex } = get();
    const page = project?.pages[activePageIndex];
    if (!project || !page) return;
    const sorted = [...page.elements].sort((a, b) => a.zIndex - b.zIndex);
    const idx = sorted.findIndex((e) => e.id === elementId);
    if (idx === -1) return;

    const item = sorted[idx];
    sorted.splice(idx, 1);
    if (action === 'front') sorted.push(item);
    else if (action === 'back') sorted.unshift(item);
    else if (action === 'forward') sorted.splice(Math.min(sorted.length, idx + 1), 0, item);
    else if (action === 'backward') sorted.splice(Math.max(0, idx - 1), 0, item);

    get().checkpoint();
    const reindexed = sorted.map((el, z) => ({ ...el, zIndex: z * 2 }));
    const pages = project.pages.map((pg, i) =>
      i === activePageIndex ? { ...pg, elements: reindexed } : pg
    );
    set({
      project: { ...project, pages, updatedAt: new Date().toISOString() },
      dirty: true,
    });
    scheduleAutosave(get);
  },

  alignSelectedElements: (mode) => {
    const { project, activePageIndex, selectedElementIds } = get();
    const page = project?.pages[activePageIndex];
    if (!project || !page || selectedElementIds.length === 0) return;
    const targets = page.elements.filter((e) => selectedElementIds.includes(e.id) && !e.locked);
    if (targets.length === 0) return;

    // Single selection aligns to page margins; multi-selection aligns to selection bounding box
    const refLeft =
      targets.length === 1 ? page.margins.left : Math.min(...targets.map((e) => e.x));
    const refRight =
      targets.length === 1
        ? page.width - page.margins.right
        : Math.max(...targets.map((e) => e.x + e.width));
    const refTop =
      targets.length === 1 ? page.margins.top : Math.min(...targets.map((e) => e.y));
    const refBottom =
      targets.length === 1
        ? page.height - page.margins.bottom
        : Math.max(...targets.map((e) => e.y + e.height));
    const refCenterX = (refLeft + refRight) / 2;
    const refCenterY = (refTop + refBottom) / 2;

    const updates = targets.map((e) => {
      let x = e.x;
      let y = e.y;
      if (mode === 'left') x = refLeft;
      if (mode === 'right') x = refRight - e.width;
      if (mode === 'center') x = refCenterX - e.width / 2;
      if (mode === 'top') y = refTop;
      if (mode === 'bottom') y = refBottom - e.height;
      if (mode === 'middle') y = refCenterY - e.height / 2;
      return {
        id: e.id,
        patch: { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 },
      };
    });
    get().updateElementsBatch(updates, true);
  },

  distributeSelectedElements: (axis) => {
    const { project, activePageIndex, selectedElementIds } = get();
    const page = project?.pages[activePageIndex];
    if (!project || !page || selectedElementIds.length < 3) return;
    const targets = page.elements.filter((e) => selectedElementIds.includes(e.id) && !e.locked);
    if (targets.length < 3) return;

    if (axis === 'horizontal') {
      const sorted = [...targets].sort((a, b) => a.x - b.x);
      const minX = sorted[0].x;
      const maxRight = sorted[sorted.length - 1].x + sorted[sorted.length - 1].width;
      const totalW = sorted.reduce((s, e) => s + e.width, 0);
      const gap = (maxRight - minX - totalW) / (sorted.length - 1);
      let cursor = minX;
      const updates = sorted.map((e) => {
        const nextX = Math.round(cursor * 100) / 100;
        cursor += e.width + gap;
        return { id: e.id, patch: { x: nextX } };
      });
      get().updateElementsBatch(updates, true);
    } else {
      const sorted = [...targets].sort((a, b) => a.y - b.y);
      const minY = sorted[0].y;
      const maxBottom = sorted[sorted.length - 1].y + sorted[sorted.length - 1].height;
      const totalH = sorted.reduce((s, e) => s + e.height, 0);
      const gap = (maxBottom - minY - totalH) / (sorted.length - 1);
      let cursor = minY;
      const updates = sorted.map((e) => {
        const nextY = Math.round(cursor * 100) / 100;
        cursor += e.height + gap;
        return { id: e.id, patch: { y: nextY } };
      });
      get().updateElementsBatch(updates, true);
    }
  },

  moveSelectedElementsToPage: (targetPageIndex) => {
    const { project, activePageIndex, selectedElementIds } = get();
    if (!project || targetPageIndex === activePageIndex || selectedElementIds.length === 0) return;
    if (!project.pages[targetPageIndex]) return;
    const srcPage = project.pages[activePageIndex];
    const dstPage = project.pages[targetPageIndex];
    const sel = new Set(selectedElementIds);
    const moving = srcPage.elements.filter((e) => sel.has(e.id) && !e.locked);
    if (moving.length === 0) return;

    get().checkpoint();
    const movingIds = new Set(moving.map((e) => e.id));
    let maxZ = dstPage.elements.reduce((m, e) => Math.max(m, e.zIndex), 10);
    const movedClones = moving.map((e) => {
      maxZ += 1;
      return { ...structuredClone(e), pageId: dstPage.id, zIndex: maxZ };
    });

    const pages = project.pages.map((pg, idx) => {
      if (idx === activePageIndex) {
        return { ...pg, elements: pg.elements.filter((e) => !movingIds.has(e.id)) };
      }
      if (idx === targetPageIndex) {
        return { ...pg, elements: [...pg.elements, ...movedClones] };
      }
      return pg;
    });
    set({
      project: { ...project, pages, updatedAt: new Date().toISOString() },
      activePageIndex: targetPageIndex,
      selectedPageIndices: [targetPageIndex],
      selectedElementIds: movedClones.map((e) => e.id),
      dirty: true,
    });
    scheduleAutosave(get);
  },

  registerAsset: (asset) => {
    const { project } = get();
    if (!project) return;
    set({
      project: {
        ...project,
        assets: { ...project.assets, [asset.id]: asset },
        updatedAt: new Date().toISOString(),
      },
      dirty: true,
    });
    scheduleAutosave(get);
  },

  registerFont: (font, asset) => {
    const { project } = get();
    if (!project) return;
    const nextAssets = asset ? { ...project.assets, [asset.id]: asset } : project.assets;
    const nextProject: ProjectDocument = {
      ...project,
      assets: nextAssets,
      fonts: [...project.fonts, font],
      updatedAt: new Date().toISOString(),
    };
    void registerProjectFontsInBrowser(nextProject);
    set({ project: nextProject, dirty: true });
    scheduleAutosave(get);
  },

  saveNow: async () => {
    const { project } = get();
    if (!project) return;
    set({ saveStatus: 'saving' });
    const stamped: ProjectDocument = { ...project, updatedAt: new Date().toISOString() };
    await saveProjectToIndexedDb(stamped);
    try {
      await saveBackendProject(stamped);
      set({
        saveStatus: 'saved',
        lastSavedAt: stamped.updatedAt,
        dirty: false,
        backendOnline: true,
      });
    } catch {
      set({
        saveStatus: 'offline-saved',
        lastSavedAt: stamped.updatedAt,
        dirty: false,
        backendOnline: false,
      });
    }
  },
}));

export function getPageDisplayLabel(page: PageModel, lang: LanguageCode): string {
  return lang === 'fa' ? toPersianDigits(page.index + 1) : String(page.index + 1);
}
