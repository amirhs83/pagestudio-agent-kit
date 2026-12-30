import { beforeEach, describe, expect, it } from 'vitest';
import { useEditorStore } from '../store/editorStore';
import {
  computeImageDpi,
  computeValidationIssues,
  createBlankProject,
  createImageElement,
  createTextElement,
} from '../utils/documentHelpers';
import type { ImageElement, TextElement } from '../types/document';

describe('PageStudio Document Store & Editing Engine', () => {
  beforeEach(() => {
    useEditorStore.getState().closeProject();
    const proj = createBlankProject('تست ویرایشگر', 'A4', 'fa');
    useEditorStore.getState().openProject(proj);
  });

  it('creates a valid Persian RTL A4 project by default', () => {
    const { project } = useEditorStore.getState();
    expect(project).not.toBeNull();
    expect(project?.defaultLanguage).toBe('fa');
    expect(project?.pages).toHaveLength(1);
    expect(project?.pages[0].width).toBe(210);
    expect(project?.pages[0].height).toBe(297);
    expect(project?.pages[0].elements.length).toBeGreaterThanOrEqual(2);
  });

  it('edits text, typography, and supports full Undo/Redo', () => {
    const store = useEditorStore.getState();
    const firstEl = store.project!.pages[0].elements[0] as TextElement;
    const originalContent = firstEl.content;

    store.updateElement(firstEl.id, {
      content: 'متن فارسی با نیم‌فاصله: صفحه‌آرایی حرفه‌ای',
      style: { ...firstEl.style, fontSize: 24, fontWeight: 800, color: '#2563eb' },
    } as Partial<TextElement>);

    let updated = useEditorStore.getState().project!.pages[0].elements[0] as TextElement;
    expect(updated.content).toContain('صفحه‌آرایی');
    expect(updated.style.fontSize).toBe(24);

    // Undo restores original text & size
    useEditorStore.getState().undo();
    updated = useEditorStore.getState().project!.pages[0].elements[0] as TextElement;
    expect(updated.content).toBe(originalContent);
    expect(updated.style.fontSize).toBe(firstEl.style.fontSize);

    // Redo reapplies edit
    useEditorStore.getState().redo();
    updated = useEditorStore.getState().project!.pages[0].elements[0] as TextElement;
    expect(updated.content).toContain('صفحه‌آرایی');
  });

  it('manages pages: add, duplicate, reorder, and delete', () => {
    const s = useEditorStore.getState();
    s.addPage('A5');
    expect(useEditorStore.getState().project!.pages).toHaveLength(2);
    expect(useEditorStore.getState().project!.pages[1].preset).toBe('A5');

    useEditorStore.getState().duplicatePage(0);
    expect(useEditorStore.getState().project!.pages).toHaveLength(3);

    const firstId = useEditorStore.getState().project!.pages[0].id;
    useEditorStore.getState().reorderPages(0, 2);
    expect(useEditorStore.getState().project!.pages[2].id).toBe(firstId);

    useEditorStore.getState().deletePages([1]);
    expect(useEditorStore.getState().project!.pages).toHaveLength(2);
  });

  it('supports grouping, alignment, distribution, copy/paste across pages, and DPI validation', () => {
    const pageId = useEditorStore.getState().project!.pages[0].id;
    const t1 = createTextElement(pageId, { x: 10, y: 20, width: 30, height: 10 });
    const t2 = createTextElement(pageId, { x: 60, y: 40, width: 30, height: 10 });
    const t3 = createTextElement(pageId, { x: 140, y: 60, width: 30, height: 10 });
    useEditorStore.getState().addElement(t1);
    useEditorStore.getState().addElement(t2);
    useEditorStore.getState().addElement(t3);

    useEditorStore.getState().selectElements([t1.id, t2.id, t3.id]);
    useEditorStore.getState().groupSelectedElements();
    const grouped = useEditorStore
      .getState()
      .project!.pages[0].elements.filter((e) => [t1.id, t2.id, t3.id].includes(e.id));
    expect(grouped[0].groupId).toBeTruthy();
    expect(grouped[0].groupId).toBe(grouped[2].groupId);

    // Distribute horizontally
    useEditorStore.getState().distributeSelectedElements('horizontal');
    const dist = useEditorStore
      .getState()
      .project!.pages[0].elements.filter((e) => [t1.id, t2.id, t3.id].includes(e.id))
      .sort((a, b) => a.x - b.x);
    expect(dist[1].x).toBeCloseTo(75, 0);

    // Copy & paste to a newly added page
    useEditorStore.getState().copySelectedElements();
    useEditorStore.getState().addPage();
    useEditorStore.getState().pasteElements();
    expect(useEditorStore.getState().project!.pages[1].elements).toHaveLength(3);

    // Image DPI & overflow validation checks
    const lowDpiImg: ImageElement = createImageElement(pageId, 'a1', 200, 100, {
      width: 150,
      height: 75,
    });
    expect(computeImageDpi(lowDpiImg)).toBeLessThan(100);
    useEditorStore.getState().selectPage(0);
    useEditorStore.getState().addElement(lowDpiImg);
    useEditorStore.getState().updateElement(t1.id, { overflowDetected: true } as Partial<TextElement>);

    const issues = computeValidationIssues(useEditorStore.getState().project);
    expect(issues.some((i) => i.code === 'TEXT_OVERFLOW')).toBe(true);
    expect(issues.some((i) => i.code === 'LOW_DPI')).toBe(true);
  });
});
