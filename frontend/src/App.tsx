import React, { useEffect, useRef } from 'react';
import { CanvasWorkspace, type CanvasWorkspaceHandle } from './components/CanvasWorkspace';
import { Dashboard } from './components/Dashboard';
import { ExportModal } from './components/ExportModal';
import { ImportModal } from './components/ImportModal';
import { LeftSidebar } from './components/LeftSidebar';
import { ProjectSettingsModal } from './components/ProjectSettingsModal';
import { RightPropertiesPanel } from './components/RightPropertiesPanel';
import { StatusBar } from './components/StatusBar';
import { TopToolbar } from './components/TopToolbar';
import { fetchCapabilities } from './services/api';
import { useEditorStore } from './store/editorStore';

export const App: React.FC = () => {
  const {
    lang,
    theme,
    project,
    previewMode,
    editingTextId,
    setCapabilities,
    undo,
    redo,
    copySelectedElements,
    cutSelectedElements,
    pasteElements,
    selectAllElements,
    deleteSelectedElements,
    saveNow,
    setTool,
    clearSelection,
  } = useEditorStore();

  const canvasRef = useRef<CanvasWorkspaceHandle>(null);

  // Sync document direction & dark mode class
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'fa' ? 'rtl' : 'ltr';
  }, [lang]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  // Discover local processing capabilities on mount
  useEffect(() => {
    let active = true;
    fetchCapabilities()
      .then((caps) => {
        if (active) setCapabilities(caps, true);
      })
      .catch(() => {
        if (active) setCapabilities(null, false);
      });
    return () => {
      active = false;
    };
  }, [setCapabilities]);

  // Global keyboard shortcuts (Section 10)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!project) return;

      const target = e.target as HTMLElement | null;
      const inInput =
        Boolean(editingTextId) ||
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;

      const mod = e.ctrlKey || e.metaKey;

      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveNow();
        return;
      }

      if (inInput) return;

      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
        return;
      }
      if ((mod && e.key.toLowerCase() === 'z' && e.shiftKey) || (mod && e.key.toLowerCase() === 'y')) {
        e.preventDefault();
        redo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        copySelectedElements();
        return;
      }
      if (mod && e.key.toLowerCase() === 'x') {
        e.preventDefault();
        cutSelectedElements();
        return;
      }
      if (mod && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        pasteElements();
        return;
      }
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        selectAllElements();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelectedElements();
        return;
      }
      if (e.key === 'Escape') {
        clearSelection();
        setTool('select');
        return;
      }

      // Single-letter tool shortcuts
      if (!mod && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'v') setTool('select');
        else if (k === 'h') setTool('pan');
        else if (k === 't') setTool('text');
        else if (k === 'r') setTool('rect');
        else if (k === 'l') setTool('line');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    project,
    editingTextId,
    undo,
    redo,
    copySelectedElements,
    cutSelectedElements,
    pasteElements,
    selectAllElements,
    deleteSelectedElements,
    saveNow,
    setTool,
    clearSelection,
  ]);

  return (
    <div className="h-full w-full flex flex-col overflow-hidden">
      {!project ? (
        <Dashboard />
      ) : (
        <div className="h-full w-full flex flex-col overflow-hidden">
          <TopToolbar
            onFitPage={() => canvasRef.current?.fitPage()}
            onFitWidth={() => canvasRef.current?.fitWidth()}
          />
          <div className="flex-1 flex overflow-hidden min-h-0">
            {!previewMode && <LeftSidebar />}
            <CanvasWorkspace ref={canvasRef} />
            {!previewMode && <RightPropertiesPanel />}
          </div>
          <StatusBar />
        </div>
      )}

      {/* Global Modals */}
      <ImportModal />
      <ExportModal />
      <ProjectSettingsModal />
    </div>
  );
};
