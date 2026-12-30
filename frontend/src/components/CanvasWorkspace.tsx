import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  Circle,
  Crop,
  Hand,
  Image as ImageIcon,
  Minus,
  MousePointer2,
  RotateCw,
  Square,
  Type,
} from 'lucide-react';
import { getTranslations } from '../i18n/translations';
import { extractBackgroundRegion, uploadProjectAsset } from '../services/api';
import { useEditorStore } from '../store/editorStore';
import type {
  EditorTool,
  ImageElement,
  PageElement,
  PageModel,
  TextElement,
} from '../types/document';
import {
  MM_TO_PX,
  computeImageDpi,
  createImageElement,
  createLineElement,
  createShapeElement,
  createTextElement,
  formatNumberForLang,
  toPersianDigits,
  uid,
} from '../utils/documentHelpers';

export interface CanvasWorkspaceHandle {
  fitPage: () => void;
  fitWidth: () => void;
}

interface SnapGuide {
  axis: 'x' | 'y';
  posMm: number;
}

interface MarqueeBox {
  startX: number;
  startY: number;
  curX: number;
  curY: number;
}

type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export const CanvasWorkspace = forwardRef<CanvasWorkspaceHandle>((_, ref) => {
  const {
    lang,
    project,
    activePageIndex,
    selectedElementIds,
    editingTextId,
    tool,
    zoom,
    showRulers,
    showGrid,
    snapToGrid,
    gridSizeMm,
    showMargins,
    showSafeArea,
    showBleed,
    showObjectBounds,
    previewMode,
    compareOriginalOpacity,
    setTool,
    setZoom,
    selectElements,
    clearSelection,
    setEditingTextId,
    addElement,
    updateElement,
    updateElementsBatch,
    checkpoint,
    registerAsset,
  } = useEditorStore();

  const t = getTranslations(lang);
  const viewportRef = useRef<HTMLDivElement>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);

  const [guides, setGuides] = useState<SnapGuide[]>([]);
  const [marquee, setMarquee] = useState<MarqueeBox | null>(null);
  const [regionBusy, setRegionBusy] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [spacePressed, setSpacePressed] = useState(false);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);

  const activePage: PageModel | undefined = project?.pages[activePageIndex];
  const baseWidthPx = (activePage?.width ?? 210) * MM_TO_PX;
  const baseHeightPx = (activePage?.height ?? 297) * MM_TO_PX;

  const fitPage = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || !activePage) return;
    const pad = 76;
    const availW = Math.max(200, vp.clientWidth - pad);
    const availH = Math.max(200, vp.clientHeight - pad);
    const z = Math.min(availW / (activePage.width * MM_TO_PX), availH / (activePage.height * MM_TO_PX));
    setZoom(Math.max(0.25, Math.min(2.0, z)));
  }, [activePage, setZoom]);

  const fitWidth = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || !activePage) return;
    const availW = Math.max(200, vp.clientWidth - 88);
    const z = availW / (activePage.width * MM_TO_PX);
    setZoom(Math.max(0.25, Math.min(2.5, z)));
  }, [activePage, setZoom]);

  useImperativeHandle(ref, () => ({ fitPage, fitWidth }), [fitPage, fitWidth]);

  // Fit page automatically when opening a project
  useEffect(() => {
    const timer = setTimeout(() => fitPage(), 50);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id]);

  // Spacebar temporary pan
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !editingTextId && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        setSpacePressed(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [editingTextId]);

  if (!project || !activePage) return null;

  const clientToPageMm = (clientX: number, clientY: number): { x: number; y: number } => {
    const rect = paperRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const x = (clientX - rect.left) / (MM_TO_PX * zoom);
    const y = (clientY - rect.top) / (MM_TO_PX * zoom);
    return { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 };
  };

  // Snap helper for single/group drag
  const computeSnappedPos = (
    rawX: number,
    rawY: number,
    boxW: number,
    boxH: number,
    movingIds: Set<string>
  ): { x: number; y: number; guides: SnapGuide[] } => {
    let x = rawX;
    let y = rawY;
    const activeGuides: SnapGuide[] = [];
    const threshold = 1.4; // mm

    const xTargets: number[] = [
      0,
      activePage.margins.left,
      activePage.width / 2,
      activePage.width - activePage.margins.right,
      activePage.width,
    ];
    const yTargets: number[] = [
      0,
      activePage.margins.top,
      activePage.height / 2,
      activePage.height - activePage.margins.bottom,
      activePage.height,
    ];

    for (const sib of activePage.elements) {
      if (movingIds.has(sib.id) || !sib.visible || sib.type === 'background') continue;
      xTargets.push(sib.x, sib.x + sib.width / 2, sib.x + sib.width);
      yTargets.push(sib.y, sib.y + sib.height / 2, sib.y + sib.height);
    }

    // Check left, center, right edges against targets
    let snappedX = false;
    for (const tVal of xTargets) {
      if (Math.abs(rawX - tVal) < threshold) {
        x = tVal;
        activeGuides.push({ axis: 'x', posMm: tVal });
        snappedX = true;
        break;
      }
      if (Math.abs(rawX + boxW / 2 - tVal) < threshold) {
        x = tVal - boxW / 2;
        activeGuides.push({ axis: 'x', posMm: tVal });
        snappedX = true;
        break;
      }
      if (Math.abs(rawX + boxW - tVal) < threshold) {
        x = tVal - boxW;
        activeGuides.push({ axis: 'x', posMm: tVal });
        snappedX = true;
        break;
      }
    }

    let snappedY = false;
    for (const tVal of yTargets) {
      if (Math.abs(rawY - tVal) < threshold) {
        y = tVal;
        activeGuides.push({ axis: 'y', posMm: tVal });
        snappedY = true;
        break;
      }
      if (Math.abs(rawY + boxH / 2 - tVal) < threshold) {
        y = tVal - boxH / 2;
        activeGuides.push({ axis: 'y', posMm: tVal });
        snappedY = true;
        break;
      }
      if (Math.abs(rawY + boxH - tVal) < threshold) {
        y = tVal - boxH;
        activeGuides.push({ axis: 'y', posMm: tVal });
        snappedY = true;
        break;
      }
    }

    if (snapToGrid && !snappedX) {
      x = Math.round(x / gridSizeMm) * gridSizeMm;
    }
    if (snapToGrid && !snappedY) {
      y = Math.round(y / gridSizeMm) * gridSizeMm;
    }

    return {
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
      guides: activeGuides,
    };
  };

  // Start dragging selected element(s)
  const handleElementPointerDown = (e: React.PointerEvent, el: PageElement) => {
    if (previewMode || tool === 'pan' || spacePressed || tool === 'region-extract') return;
    if (editingTextId === el.id) return;
    e.stopPropagation();

    const isMultiKey = e.shiftKey || e.ctrlKey || e.metaKey;
    let currentSelected = selectedElementIds;
    if (!selectedElementIds.includes(el.id) || isMultiKey) {
      selectElements([el.id], isMultiKey);
      currentSelected = isMultiKey
        ? Array.from(new Set([...selectedElementIds, el.id]))
        : [el.id];
    }

    if (el.locked) return;

    const movingEls = activePage.elements.filter(
      (item) => currentSelected.includes(item.id) && !item.locked
    );
    if (movingEls.length === 0) return;

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const origins = movingEls.map((m) => ({
      id: m.id,
      x: m.x,
      y: m.y,
      w: m.width,
      h: m.height,
    }));
    const movingIdSet = new Set(origins.map((o) => o.id));
    const lead = origins[0];
    let hasMoved = false;

    const onMove = (ev: PointerEvent) => {
      const dxMm = (ev.clientX - startClientX) / (MM_TO_PX * zoom);
      const dyMm = (ev.clientY - startClientY) / (MM_TO_PX * zoom);
      if (!hasMoved && Math.hypot(dxMm, dyMm) < 0.4) return;
      if (!hasMoved) {
        checkpoint();
        hasMoved = true;
      }

      const snapped = computeSnappedPos(
        lead.x + dxMm,
        lead.y + dyMm,
        lead.w,
        lead.h,
        movingIdSet
      );
      const finalDx = snapped.x - lead.x;
      const finalDy = snapped.y - lead.y;
      setGuides(snapped.guides);

      updateElementsBatch(
        origins.map((o) => ({
          id: o.id,
          patch: {
            x: Math.round((o.x + finalDx) * 100) / 100,
            y: Math.round((o.y + finalDy) * 100) / 100,
          },
        })),
        false
      );
    };

    const onUp = () => {
      setGuides([]);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // 8-handle resizing
  const handleResizePointerDown = (
    e: React.PointerEvent,
    el: PageElement,
    handle: ResizeHandle
  ) => {
    if (el.locked) return;
    e.stopPropagation();
    e.preventDefault();

    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { x: el.x, y: el.y, w: el.width, h: el.height };
    const ratio = orig.w / Math.max(0.1, orig.h);
    const keepRatio =
      (el.type === 'image' || el.type === 'image-region') && el.lockAspectRatio;
    let started = false;

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / (MM_TO_PX * zoom);
      const dy = (ev.clientY - startY) / (MM_TO_PX * zoom);
      if (!started && Math.hypot(dx, dy) < 0.3) return;
      if (!started) {
        checkpoint();
        started = true;
      }

      let x = orig.x;
      let y = orig.y;
      let w = orig.w;
      let h = orig.h;

      if (handle.includes('e')) w = Math.max(4, orig.w + dx);
      if (handle.includes('s')) h = Math.max(3, orig.h + dy);
      if (handle.includes('w')) {
        const nw = Math.max(4, orig.w - dx);
        x = orig.x + (orig.w - nw);
        w = nw;
      }
      if (handle.includes('n')) {
        const nh = Math.max(3, orig.h - dy);
        y = orig.y + (orig.h - nh);
        h = nh;
      }

      if ((keepRatio || ev.shiftKey) && handle.length === 2) {
        if (Math.abs(dx) >= Math.abs(dy)) {
          const nextH = Math.max(3, w / ratio);
          if (handle.includes('n')) y = orig.y + (orig.h - nextH);
          h = nextH;
        } else {
          const nextW = Math.max(4, h * ratio);
          if (handle.includes('w')) x = orig.x + (orig.w - nextW);
          w = nextW;
        }
      }

      updateElement(
        el.id,
        {
          x: Math.round(x * 100) / 100,
          y: Math.round(y * 100) / 100,
          width: Math.round(w * 100) / 100,
          height: Math.round(h * 100) / 100,
        },
        false
      );
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Rotation handle
  const handleRotatePointerDown = (e: React.PointerEvent, el: PageElement) => {
    if (el.locked) return;
    e.stopPropagation();
    e.preventDefault();
    const rect = paperRef.current?.getBoundingClientRect();
    if (!rect) return;
    const cx = rect.left + (el.x + el.width / 2) * MM_TO_PX * zoom;
    const cy = rect.top + (el.y + el.height / 2) * MM_TO_PX * zoom;
    checkpoint();

    const onMove = (ev: PointerEvent) => {
      let deg = (Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180) / Math.PI + 90;
      if (ev.shiftKey) deg = Math.round(deg / 15) * 15;
      else deg = Math.round(deg);
      updateElement(el.id, { rotation: ((deg % 360) + 360) % 360 }, false);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Canvas background / paper click, marquee select, creation tools, region extraction
  const handlePaperPointerDown = (e: React.PointerEvent) => {
    if (previewMode) return;
    if (tool === 'pan' || spacePressed) return;

    const pt = clientToPageMm(e.clientX, e.clientY);

    if (tool === 'text') {
      const el = createTextElement(activePage.id, {
        x: Math.max(5, Math.min(activePage.width - 60, pt.x)),
        y: Math.max(5, Math.min(activePage.height - 20, pt.y)),
        width: Math.min(120, activePage.width - pt.x - 10),
        direction: lang === 'fa' ? 'rtl' : 'ltr',
        textAlign: lang === 'fa' ? 'right' : 'left',
      });
      addElement(el);
      setEditingTextId(el.id);
      return;
    }

    if (tool === 'rect' || tool === 'ellipse') {
      const el = createShapeElement(
        activePage.id,
        tool === 'ellipse' ? 'ellipse' : 'rectangle',
        { x: pt.x, y: pt.y }
      );
      addElement(el);
      return;
    }

    if (tool === 'line') {
      const el = createLineElement(activePage.id, { x: pt.x, y: pt.y, width: 90 });
      addElement(el);
      return;
    }

    if (tool === 'image') {
      imageInputRef.current?.click();
      return;
    }

    // Select tool marquee OR Region Extract marquee
    clearSelection();
    const startPt = pt;
    setMarquee({ startX: startPt.x, startY: startPt.y, curX: startPt.x, curY: startPt.y });

    const onMove = (ev: PointerEvent) => {
      const cur = clientToPageMm(ev.clientX, ev.clientY);
      setMarquee({ startX: startPt.x, startY: startPt.y, curX: cur.x, curY: cur.y });
    };

    const onUp = async (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const end = clientToPageMm(ev.clientX, ev.clientY);
      const rx = Math.min(startPt.x, end.x);
      const ry = Math.min(startPt.y, end.y);
      const rw = Math.abs(end.x - startPt.x);
      const rh = Math.abs(end.y - startPt.y);
      setMarquee(null);

      if (rw < 2 || rh < 2) return;

      if (tool === 'region-extract') {
        const bgEl = activePage.elements.find((el) => el.type === 'background');
        const sourceAssetId =
          (bgEl?.type === 'background' ? bgEl.assetId : null) || activePage.sourcePreviewAssetId;
        if (!sourceAssetId) return;
        setRegionBusy(true);
        try {
          const res = await extractBackgroundRegion(project.id, {
            sourceAssetId,
            xRatio: Math.max(0, Math.min(1, rx / activePage.width)),
            yRatio: Math.max(0, Math.min(1, ry / activePage.height)),
            wRatio: Math.max(0.01, Math.min(1, rw / activePage.width)),
            hRatio: Math.max(0.01, Math.min(1, rh / activePage.height)),
            inpaintBackground: false,
          });
          registerAsset(res.regionAsset);
          const regEl = createImageElement(
            activePage.id,
            res.regionAsset.id,
            res.regionAsset.width || 400,
            res.regionAsset.height || 300,
            {
              type: 'image-region',
              name: lang === 'fa' ? 'ناحیه تصویری جداشده' : 'Extracted Image Region',
              x: Math.round(rx * 100) / 100,
              y: Math.round(ry * 100) / 100,
              width: Math.round(rw * 100) / 100,
              height: Math.round(rh * 100) / 100,
            }
          );
          addElement(regEl);
        } catch (err) {
          console.error('Region extract failed:', err);
        } finally {
          setRegionBusy(false);
        }
        return;
      }

      // Select intersecting unlocked elements
      const hitIds = activePage.elements
        .filter((el) => {
          if (!el.visible || el.locked || el.type === 'background') return false;
          return (
            el.x < rx + rw &&
            el.x + el.width > rx &&
            el.y < ry + rh &&
            el.y + el.height > ry
          );
        })
        .map((el) => el.id);
      if (hitIds.length > 0) selectElements(hitIds);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Viewport panning (Pan tool or Space + drag)
  const handleViewportPointerDown = (e: React.PointerEvent) => {
    if (tool !== 'pan' && !spacePressed && e.button !== 1) return;
    const vp = viewportRef.current;
    if (!vp) return;
    e.preventDefault();
    setIsPanning(true);
    const startX = e.clientX;
    const startY = e.clientY;
    const scrollL = vp.scrollLeft;
    const scrollT = vp.scrollTop;

    const onMove = (ev: PointerEvent) => {
      vp.scrollLeft = scrollL - (ev.clientX - startX);
      vp.scrollTop = scrollT - (ev.clientY - startY);
    };
    const onUp = () => {
      setIsPanning(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Ctrl + Wheel zoom
  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.08 : -0.08;
      setZoom(zoom + delta);
    }
  };

  // Upload image helper (used by toolbar Image tool or drag-and-drop onto canvas/image)
  const uploadAndInsertOrReplaceImage = async (
    file: File,
    replaceElementId?: string,
    dropPosMm?: { x: number; y: number }
  ) => {
    if (!file.type.startsWith('image/')) return;
    try {
      const asset = await uploadProjectAsset(project.id, file, 'image');
      registerAsset(asset);
      if (replaceElementId) {
        updateElement(replaceElementId, (prev) => {
          if (prev.type !== 'image' && prev.type !== 'image-region') return prev;
          return {
            ...prev,
            originalAssetId: prev.originalAssetId || prev.assetId,
            assetId: asset.id,
            naturalWidth: asset.width || prev.naturalWidth,
            naturalHeight: asset.height || prev.naturalHeight,
            crop: { top: 0, right: 0, bottom: 0, left: 0 },
          };
        });
      } else {
        const w = Math.min(100, activePage.width - 30);
        const nw = asset.width || 800;
        const nh = asset.height || 600;
        const el = createImageElement(activePage.id, asset.id, nw, nh, {
          name: file.name.replace(/\.[^.]+$/, ''),
          x: dropPosMm ? Math.max(5, dropPosMm.x - w / 2) : 35,
          y: dropPosMm ? Math.max(5, dropPosMm.y - (w * nh) / nw / 2) : 40,
          width: w,
        });
        addElement(el);
      }
    } catch {
      // Offline fallback: read local data URL
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        const img = new window.Image();
        img.onload = () => {
          const aid = uid('asset');
          registerAsset({
            id: aid,
            kind: 'image',
            filename: file.name,
            mimeType: file.type,
            sizeBytes: file.size,
            width: img.naturalWidth,
            height: img.naturalHeight,
            url: dataUrl,
          });
          if (replaceElementId) {
            updateElement(replaceElementId, (prev) =>
              prev.type === 'image' || prev.type === 'image-region'
                ? {
                    ...prev,
                    originalAssetId: prev.originalAssetId || prev.assetId,
                    assetId: aid,
                    naturalWidth: img.naturalWidth,
                    naturalHeight: img.naturalHeight,
                  }
                : prev
            );
          } else {
            addElement(
              createImageElement(activePage.id, aid, img.naturalWidth, img.naturalHeight, {
                name: file.name.replace(/\.[^.]+$/, ''),
              })
            );
          }
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    }
  };

  const handleFileDropOnPaper = async (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    setDropTargetId(null);
    if (!file || !file.type.startsWith('image/')) return;
    const pos = clientToPageMm(e.clientX, e.clientY);
    await uploadAndInsertOrReplaceImage(file, undefined, pos);
  };

  const sortedElements = [...activePage.elements].sort((a, b) => a.zIndex - b.zIndex);
  const originalPreviewUrl = activePage.sourcePreviewAssetId
    ? project.assets[activePage.sourcePreviewAssetId]?.url
    : null;

  const toolItems: Array<{ id: EditorTool; icon: React.ReactNode; title: string }> = [
    { id: 'select', icon: <MousePointer2 className="w-4 h-4" />, title: t.tools.select },
    { id: 'pan', icon: <Hand className="w-4 h-4" />, title: t.tools.pan },
    { id: 'text', icon: <Type className="w-4 h-4" />, title: t.tools.text },
    { id: 'image', icon: <ImageIcon className="w-4 h-4" />, title: t.tools.image },
    { id: 'rect', icon: <Square className="w-4 h-4" />, title: t.tools.rect },
    { id: 'ellipse', icon: <Circle className="w-4 h-4" />, title: t.tools.ellipse },
    { id: 'line', icon: <Minus className="w-4 h-4" />, title: t.tools.line },
    { id: 'region-extract', icon: <Crop className="w-4 h-4" />, title: t.tools.regionExtract },
  ];

  const pageNumberLabel = () => {
    const num = activePage.pageNumber.startAt + activePageIndex;
    if (activePage.pageNumber.format === 'persian') return toPersianDigits(num);
    if (activePage.pageNumber.format === 'page-of-total') {
      return `صفحه ${toPersianDigits(num)} از ${toPersianDigits(project.pages.length)}`;
    }
    return String(num);
  };

  return (
    <div className="flex-1 relative flex flex-col overflow-hidden ps-desk-bg">
      {/* Hidden input for Image tool */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void uploadAndInsertOrReplaceImage(f);
          setTool('select');
          e.target.value = '';
        }}
      />

      {/* Floating Canvas Tool Rail */}
      {!previewMode && (
        <div className="absolute top-4 start-4 z-20 flex flex-col gap-1 p-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 backdrop-blur-xs shadow-md">
          {toolItems.map((item) => (
            <button
              key={item.id}
              title={item.title}
              onClick={() => {
                if (item.id === 'image') {
                  imageInputRef.current?.click();
                } else {
                  setTool(item.id);
                }
              }}
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                tool === item.id
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-subtle)]'
              }`}
            >
              {item.icon}
            </button>
          ))}
        </div>
      )}

      {regionBusy && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-30 px-3 py-1.5 rounded-full bg-slate-900 text-white text-xs shadow-lg">
          {lang === 'fa' ? 'در حال استخراج ناحیه تصویری...' : 'Extracting image region...'}
        </div>
      )}

      {tool === 'region-extract' && !previewMode && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 px-3.5 py-1.5 rounded-full bg-blue-600 text-white text-xs shadow-lg">
          {lang === 'fa'
            ? 'کادر مستطیلی را روی ناحیه دلخواه از صفحه بکشید تا به‌عنوان تصویر قابل جایگزینی جدا شود'
            : 'Drag a rectangle over any region on the page to extract it as a replaceable image'}
        </div>
      )}

      {/* Scrollable Canvas Viewport (Cartesian LTR plane so rulers & paper center accurately in both RTL and LTR UI) */}
      <div
        ref={viewportRef}
        dir="ltr"
        onPointerDown={handleViewportPointerDown}
        onWheel={handleWheel}
        className={`flex-1 overflow-auto relative flex items-start justify-center p-12 ${
          isPanning || tool === 'pan' || spacePressed
            ? 'cursor-grab active:cursor-grabbing'
            : tool === 'region-extract' || tool === 'text' || tool === 'rect' || tool === 'ellipse' || tool === 'line'
            ? 'cursor-crosshair'
            : 'cursor-default'
        }`}
      >
        {/* Centered Wrapper with Rulers + Paper */}
        <div className="relative shrink-0" style={{ paddingTop: showRulers && !previewMode ? 22 : 0, paddingLeft: showRulers && !previewMode ? 22 : 0 }}>
          {/* Horizontal Millimeter Ruler */}
          {showRulers && !previewMode && (
            <RulerBar
              axis="horizontal"
              lengthMm={activePage.width}
              zoom={zoom}
            />
          )}

          {/* Vertical Millimeter Ruler */}
          {showRulers && !previewMode && (
            <RulerBar
              axis="vertical"
              lengthMm={activePage.height}
              zoom={zoom}
            />
          )}

          {/* Outer scaled bounding container so scrollbars match exact zoomed paper */}
          <div
            style={{
              width: baseWidthPx * zoom,
              height: baseHeightPx * zoom,
              position: 'relative',
            }}
          >
            {/* Actual 1:1 96-DPI Paper Surface scaled by CSS transform */}
            <div
              ref={paperRef}
              onPointerDown={handlePaperPointerDown}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => void handleFileDropOnPaper(e)}
              dir="ltr"
              style={{
                width: baseWidthPx,
                height: baseHeightPx,
                transform: `scale(${zoom})`,
                transformOrigin: 'top left',
                backgroundColor: activePage.backgroundColor,
              }}
              className="relative ps-paper-shadow select-none overflow-hidden"
            >
              {/* Grid overlay */}
              {showGrid && !previewMode && (
                <div
                  className="absolute inset-0 pointer-events-none z-1"
                  style={{
                    backgroundImage:
                      'linear-gradient(to right, rgba(37,99,235,0.09) 1px, transparent 1px), linear-gradient(to bottom, rgba(37,99,235,0.09) 1px, transparent 1px)',
                    backgroundSize: `${gridSizeMm * MM_TO_PX}px ${gridSizeMm * MM_TO_PX}px`,
                  }}
                />
              )}

              {/* Elements */}
              {sortedElements.map((el) => {
                if (!el.visible) return null;
                const isSelected = !previewMode && selectedElementIds.includes(el.id);
                const isEditing = !previewMode && editingTextId === el.id;

                return (
                  <CanvasElementNode
                    key={el.id}
                    el={el}
                    assets={project.assets}
                    isSelected={isSelected}
                    isSingleSelected={isSelected && selectedElementIds.length === 1}
                    isEditing={isEditing}
                    isDropTarget={dropTargetId === el.id}
                    showObjectBounds={showObjectBounds && !previewMode}
                    previewMode={previewMode}
                    zoom={zoom}
                    lang={lang}
                    onPointerDown={(e) => handleElementPointerDown(e, el)}
                    onDoubleClick={() => {
                      if (!previewMode && el.type === 'text' && !el.locked) {
                        selectElements([el.id]);
                        checkpoint();
                        setEditingTextId(el.id);
                      }
                    }}
                    onResizeStart={(e, h) => handleResizePointerDown(e, el, h)}
                    onRotateStart={(e) => handleRotatePointerDown(e, el)}
                    onTextChange={(nextContent) =>
                      updateElement(
                        el.id,
                        { content: nextContent, richHtml: null } as Partial<TextElement>,
                        false
                      )
                    }
                    onOverflowChange={(overflow) => {
                      if (el.type === 'text' && Boolean(el.overflowDetected) !== overflow) {
                        updateElement(
                          el.id,
                          { overflowDetected: overflow } as Partial<TextElement>,
                          false
                        );
                      }
                    }}
                    onFinishEdit={() => setEditingTextId(null)}
                    onDropImageFile={(file) => void uploadAndInsertOrReplaceImage(file, el.id)}
                    onDragTargetChange={(hovering) =>
                      setDropTargetId(hovering ? el.id : null)
                    }
                  />
                );
              })}

              {/* Page Header */}
              {activePage.header.enabled && activePage.header.text && (
                <div
                  dir="auto"
                  style={{
                    position: 'absolute',
                    top: `${5 * MM_TO_PX}px`,
                    left: `${activePage.margins.left * MM_TO_PX}px`,
                    right: `${activePage.margins.right * MM_TO_PX}px`,
                    textAlign: activePage.header.align,
                    fontSize: `${activePage.header.fontSize}pt`,
                    color: activePage.header.color,
                    pointerEvents: 'none',
                    zIndex: 850,
                  }}
                >
                  {activePage.header.text}
                </div>
              )}

              {/* Page Footer */}
              {activePage.footer.enabled && activePage.footer.text && (
                <div
                  dir="auto"
                  style={{
                    position: 'absolute',
                    bottom: `${5 * MM_TO_PX}px`,
                    left: `${activePage.margins.left * MM_TO_PX}px`,
                    right: `${activePage.margins.right * MM_TO_PX}px`,
                    textAlign: activePage.footer.align,
                    fontSize: `${activePage.footer.fontSize}pt`,
                    color: activePage.footer.color,
                    pointerEvents: 'none',
                    zIndex: 850,
                  }}
                >
                  {activePage.footer.text}
                </div>
              )}

              {/* Page Number */}
              {activePage.pageNumber.enabled && (
                <div
                  dir="auto"
                  style={{
                    position: 'absolute',
                    top: activePage.pageNumber.position.startsWith('top')
                      ? `${5 * MM_TO_PX}px`
                      : undefined,
                    bottom: activePage.pageNumber.position.startsWith('bottom')
                      ? `${5 * MM_TO_PX}px`
                      : undefined,
                    left: `${activePage.margins.left * MM_TO_PX}px`,
                    right: `${activePage.margins.right * MM_TO_PX}px`,
                    textAlign: activePage.pageNumber.position.endsWith('center')
                      ? 'center'
                      : activePage.pageNumber.position.endsWith('right')
                      ? 'right'
                      : 'left',
                    fontSize: `${activePage.pageNumber.fontSize}pt`,
                    color: activePage.pageNumber.color,
                    pointerEvents: 'none',
                    zIndex: 860,
                  }}
                >
                  {pageNumberLabel()}
                </div>
              )}

              {/* Original Source Comparison Overlay */}
              {compareOriginalOpacity > 0 && originalPreviewUrl && (
                <img
                  src={originalPreviewUrl}
                  alt="Original reference"
                  style={{ opacity: compareOriginalOpacity }}
                  className="absolute inset-0 w-full h-full object-fill pointer-events-none z-[880]"
                />
              )}

              {/* Margin Guides */}
              {showMargins && !previewMode && (
                <div
                  className="absolute pointer-events-none z-[900]"
                  style={{
                    top: activePage.margins.top * MM_TO_PX,
                    left: activePage.margins.left * MM_TO_PX,
                    right: activePage.margins.right * MM_TO_PX,
                    bottom: activePage.margins.bottom * MM_TO_PX,
                    border: `${1 / zoom}px dashed rgba(168, 85, 247, 0.55)`,
                  }}
                />
              )}

              {/* Safe Area Guide */}
              {showSafeArea && !previewMode && (
                <div
                  className="absolute pointer-events-none z-[901]"
                  style={{
                    top: (activePage.margins.top + activePage.safeArea) * MM_TO_PX,
                    left: (activePage.margins.left + activePage.safeArea) * MM_TO_PX,
                    right: (activePage.margins.right + activePage.safeArea) * MM_TO_PX,
                    bottom: (activePage.margins.bottom + activePage.safeArea) * MM_TO_PX,
                    border: `${1 / zoom}px dotted rgba(16, 185, 129, 0.7)`,
                  }}
                />
              )}

              {/* Bleed Guide */}
              {showBleed && !previewMode && activePage.bleed > 0 && (
                <div
                  className="absolute pointer-events-none z-[902]"
                  style={{
                    inset: activePage.bleed * MM_TO_PX,
                    border: `${1 / zoom}px solid rgba(239, 68, 68, 0.65)`,
                  }}
                />
              )}

              {/* Smart Snap Alignment Guides */}
              {guides.map((g, idx) =>
                g.axis === 'x' ? (
                  <div
                    key={`gx-${idx}`}
                    className="absolute top-0 bottom-0 pointer-events-none z-[950]"
                    style={{
                      left: g.posMm * MM_TO_PX,
                      width: `${1.5 / zoom}px`,
                      backgroundColor: '#2563eb',
                    }}
                  />
                ) : (
                  <div
                    key={`gy-${idx}`}
                    className="absolute left-0 right-0 pointer-events-none z-[950]"
                    style={{
                      top: g.posMm * MM_TO_PX,
                      height: `${1.5 / zoom}px`,
                      backgroundColor: '#2563eb',
                    }}
                  />
                )
              )}

              {/* Marquee Selection / Region Extract Box */}
              {marquee && (
                <div
                  className={`absolute pointer-events-none z-[960] ${
                    tool === 'region-extract'
                      ? 'bg-emerald-500/15 border-emerald-600'
                      : 'bg-blue-500/10 border-blue-600'
                  }`}
                  style={{
                    left: Math.min(marquee.startX, marquee.curX) * MM_TO_PX,
                    top: Math.min(marquee.startY, marquee.curY) * MM_TO_PX,
                    width: Math.abs(marquee.curX - marquee.startX) * MM_TO_PX,
                    height: Math.abs(marquee.curY - marquee.startY) * MM_TO_PX,
                    borderWidth: `${1.5 / zoom}px`,
                    borderStyle: 'dashed',
                  }}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});

CanvasWorkspace.displayName = 'CanvasWorkspace';

/* -------------------------------------------------------------------------- */
/* Individual Editable Element Node                                           */
/* -------------------------------------------------------------------------- */

interface CanvasElementNodeProps {
  el: PageElement;
  assets: Record<string, { url: string }>;
  isSelected: boolean;
  isSingleSelected: boolean;
  isEditing: boolean;
  isDropTarget: boolean;
  showObjectBounds: boolean;
  previewMode: boolean;
  zoom: number;
  lang: 'fa' | 'en';
  onPointerDown: (e: React.PointerEvent) => void;
  onDoubleClick: () => void;
  onResizeStart: (e: React.PointerEvent, h: ResizeHandle) => void;
  onRotateStart: (e: React.PointerEvent) => void;
  onTextChange: (content: string) => void;
  onOverflowChange: (overflow: boolean) => void;
  onFinishEdit: () => void;
  onDropImageFile: (file: File) => void;
  onDragTargetChange: (hovering: boolean) => void;
}

const HANDLES: Array<{ id: ResizeHandle; style: React.CSSProperties; cursor: string }> = [
  { id: 'nw', style: { top: -4, left: -4 }, cursor: 'nwse-resize' },
  { id: 'n', style: { top: -4, left: '50%', marginLeft: -4 }, cursor: 'ns-resize' },
  { id: 'ne', style: { top: -4, right: -4 }, cursor: 'nesw-resize' },
  { id: 'e', style: { top: '50%', right: -4, marginTop: -4 }, cursor: 'ew-resize' },
  { id: 'se', style: { bottom: -4, right: -4 }, cursor: 'nwse-resize' },
  { id: 's', style: { bottom: -4, left: '50%', marginLeft: -4 }, cursor: 'ns-resize' },
  { id: 'sw', style: { bottom: -4, left: -4 }, cursor: 'nesw-resize' },
  { id: 'w', style: { top: '50%', left: -4, marginTop: -4 }, cursor: 'ew-resize' },
];

const CanvasElementNode: React.FC<CanvasElementNodeProps> = ({
  el,
  assets,
  isSelected,
  isSingleSelected,
  isEditing,
  isDropTarget,
  showObjectBounds,
  previewMode,
  zoom,
  lang,
  onPointerDown,
  onDoubleClick,
  onResizeStart,
  onRotateStart,
  onTextChange,
  onOverflowChange,
  onFinishEdit,
  onDropImageFile,
  onDragTargetChange,
}) => {
  const textMeasureRef = useRef<HTMLDivElement>(null);

  // Measure real DOM text overflow cleanly without truncating
  useEffect(() => {
    if (el.type !== 'text') return;
    const node = textMeasureRef.current;
    if (!node) return;
    const overflow = node.scrollHeight > node.clientHeight + 3;
    onOverflowChange(overflow);
  }, [
    el.type === 'text' ? el.content : '',
    el.width,
    el.height,
    el.type === 'text' ? el.style.fontSize : 0,
    el.type === 'text' ? el.style.lineHeight : 0,
    el.type === 'text' ? el.style.fontFamily : '',
    el.type === 'text' ? el.style.fontWeight : 0,
    el.type,
    onOverflowChange,
  ]);

  const invScale = 1 / Math.max(0.25, zoom);
  const isOverflow = el.type === 'text' && Boolean(el.overflowDetected) && !previewMode;
  const isOcrReview =
    el.type === 'text' &&
    el.sourceMeta?.origin === 'ocr' &&
    el.sourceMeta.needsReview &&
    !previewMode;

  let outlineStyle: string | undefined;
  if (isDropTarget) {
    outlineStyle = `${2 * invScale}px solid #10b981`;
  } else if (isSelected) {
    outlineStyle = `${1.5 * invScale}px solid #2563eb`;
  } else if (isOverflow) {
    outlineStyle = `${1.5 * invScale}px dashed #dc2626`;
  } else if (isOcrReview) {
    outlineStyle = `${1.25 * invScale}px dashed #d97706`;
  } else if (showObjectBounds && el.type !== 'background') {
    outlineStyle = `${0.8 * invScale}px dashed rgba(100,116,139,0.45)`;
  }

  const containerStyle: React.CSSProperties = {
    position: 'absolute',
    left: el.x * MM_TO_PX,
    top: el.y * MM_TO_PX,
    width: el.width * MM_TO_PX,
    height: el.height * MM_TO_PX,
    zIndex: el.zIndex,
    opacity: el.opacity,
    transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
    transformOrigin: 'center center',
    outline: outlineStyle,
    cursor: previewMode
      ? 'default'
      : el.locked
      ? 'default'
      : isEditing
      ? 'text'
      : 'move',
  };

  const renderContent = () => {
    if (el.type === 'background') {
      const url = assets[el.assetId]?.url;
      return url ? (
        <img
          src={url}
          alt={el.name}
          draggable={false}
          className="w-full h-full object-fill pointer-events-none block"
        />
      ) : null;
    }

    if (el.type === 'shape') {
      return (
        <div
          className="w-full h-full"
          style={{
            backgroundColor: el.fillColor,
            border:
              el.strokeWidth > 0 && el.strokeColor !== 'transparent'
                ? `${el.strokeWidth}pt solid ${el.strokeColor}`
                : 'none',
            borderRadius: el.shapeKind === 'ellipse' ? '50%' : `${el.borderRadius * MM_TO_PX}px`,
          }}
        />
      );
    }

    if (el.type === 'line') {
      const vertical = el.height > el.width * 2;
      return (
        <div
          className="w-full h-full"
          style={
            vertical
              ? { borderLeft: `${el.strokeWidth}pt ${el.strokeStyle} ${el.strokeColor}` }
              : { borderTop: `${el.strokeWidth}pt ${el.strokeStyle} ${el.strokeColor}` }
          }
        />
      );
    }

    if (el.type === 'image' || el.type === 'image-region') {
      const url = assets[el.assetId]?.url;
      const { top, right, bottom, left } = el.crop;
      const hasCrop = top > 0.001 || right > 0.001 || bottom > 0.001 || left > 0.001;
      const flips: string[] = [];
      if (el.flipX) flips.push('scaleX(-1)');
      if (el.flipY) flips.push('scaleY(-1)');
      const flipTransform = flips.length ? flips.join(' ') : undefined;

      const visW = Math.max(0.05, 1 - left - right);
      const visH = Math.max(0.05, 1 - top - bottom);

      return (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onDragTargetChange(true);
          }}
          onDragLeave={() => onDragTargetChange(false)}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onDragTargetChange(false);
            const f = e.dataTransfer.files?.[0];
            if (f) onDropImageFile(f);
          }}
          className="w-full h-full overflow-hidden relative"
          style={{
            borderRadius: `${el.borderRadius * MM_TO_PX}px`,
            border:
              el.strokeWidth > 0 && el.strokeColor
                ? `${el.strokeWidth}pt solid ${el.strokeColor}`
                : undefined,
          }}
        >
          {url ? (
            <img
              src={url}
              alt={el.name}
              draggable={false}
              style={
                hasCrop
                  ? {
                      position: 'absolute',
                      left: `${-(left / visW) * 100}%`,
                      top: `${-(top / visH) * 100}%`,
                      width: `${(1 / visW) * 100}%`,
                      height: `${(1 / visH) * 100}%`,
                      objectFit: el.fit,
                      transform: flipTransform,
                    }
                  : {
                      width: '100%',
                      height: '100%',
                      objectFit: el.fit,
                      transform: flipTransform,
                    }
              }
            />
          ) : (
            <div className="w-full h-full bg-slate-100 flex items-center justify-center text-slate-400 text-xs">
              Missing image
            </div>
          )}
        </div>
      );
    }

    if (el.type === 'text') {
      const st = el.style;
      const justifyMap = { top: 'flex-start', middle: 'center', bottom: 'flex-end' } as const;
      const sharedTextStyle: React.CSSProperties = {
        fontFamily: `'${st.fontFamily}', 'Vazirmatn', 'Inter', 'Tahoma', sans-serif`,
        fontSize: `${st.fontSize}pt`,
        fontWeight: st.fontWeight,
        fontStyle: st.fontStyle,
        textDecoration: st.textDecoration,
        color: st.color,
        backgroundColor: st.backgroundColor,
        lineHeight: st.lineHeight,
        letterSpacing: `${st.letterSpacing}pt`,
        wordSpacing: `${st.wordSpacing}pt`,
        textAlign: st.textAlign,
        padding: `${st.paddingTop * MM_TO_PX}px ${st.paddingRight * MM_TO_PX}px ${st.paddingBottom * MM_TO_PX}px ${st.paddingLeft * MM_TO_PX}px`,
      };

      if (isEditing) {
        return (
          <textarea
            autoFocus
            dir={st.direction}
            value={el.content}
            onChange={(e) => onTextChange(e.target.value)}
            onBlur={onFinishEdit}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                onFinishEdit();
              } else if (e.shiftKey && e.code === 'Space') {
                // Insert Persian ZWNJ cleanly with Shift+Space!
                e.preventDefault();
                const ta = e.currentTarget;
                const start = ta.selectionStart;
                const end = ta.selectionEnd;
                const next = el.content.slice(0, start) + '\u200c' + el.content.slice(end);
                onTextChange(next);
                requestAnimationFrame(() => {
                  ta.selectionStart = ta.selectionEnd = start + 1;
                });
              }
            }}
            style={{
              ...sharedTextStyle,
              width: '100%',
              height: '100%',
              resize: 'none',
              border: 'none',
              outline: 'none',
              overflow: 'auto',
              display: 'block',
            }}
          />
        );
      }

      if (el.richHtml) {
        return (
          <div
            ref={textMeasureRef}
            dir={st.direction}
            className="w-full h-full flex flex-col overflow-visible break-words"
            style={{
              ...sharedTextStyle,
              justifyContent: justifyMap[st.verticalAlign],
            }}
          >
            <div
              style={{
                margin: 0,
                textIndent: st.textIndent ? `${st.textIndent * MM_TO_PX}px` : undefined,
                whiteSpace: 'pre-wrap',
              }}
              dangerouslySetInnerHTML={{ __html: el.richHtml }}
            />
          </div>
        );
      }

      const paragraphs = el.content.split('\n');
      return (
        <div
          ref={textMeasureRef}
          dir={st.direction}
          className="w-full h-full flex flex-col overflow-visible break-words"
          style={{
            ...sharedTextStyle,
            justifyContent: justifyMap[st.verticalAlign],
          }}
        >
          {paragraphs.map((line, idx) => (
            <p
              key={idx}
              style={{
                margin: 0,
                marginBottom: idx < paragraphs.length - 1 ? `${st.paragraphSpacing}pt` : 0,
                textIndent: st.textIndent ? `${st.textIndent * MM_TO_PX}px` : undefined,
                whiteSpace: 'pre-wrap',
              }}
            >
              {line || '\u00A0'}
            </p>
          ))}
        </div>
      );
    }

    return null;
  };

  const imgDpi =
    el.type === 'image' || el.type === 'image-region'
      ? computeImageDpi(el as ImageElement)
      : null;

  return (
    <div
      style={containerStyle}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      data-element-id={el.id}
      data-element-type={el.type}
    >
      {renderContent()}

      {/* Overflow / OCR Warning Badge */}
      {isOverflow && (
        <div
          style={{
            transform: `scale(${invScale})`,
            transformOrigin: 'top right',
          }}
          className="absolute -top-5 right-0 px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px] font-medium flex items-center gap-1 pointer-events-none whitespace-nowrap shadow-xs"
        >
          <AlertTriangle className="w-2.5 h-2.5" />
          {lang === 'fa' ? 'سرریز متن' : 'Overflow'}
        </div>
      )}

      {!isOverflow && isOcrReview && (
        <div
          style={{
            transform: `scale(${invScale})`,
            transformOrigin: 'top right',
          }}
          className="absolute -top-5 right-0 px-1.5 py-0.5 rounded bg-amber-500 text-white text-[10px] font-medium pointer-events-none whitespace-nowrap shadow-xs"
        >
          OCR {el.sourceMeta?.ocrConfidence ?? '?'}%
        </div>
      )}

      {/* Image Print DPI pill on selection */}
      {isSingleSelected && imgDpi !== null && (
        <div
          style={{
            transform: `scale(${invScale})`,
            transformOrigin: 'bottom left',
          }}
          className={`absolute -bottom-5 left-0 px-1.5 py-0.5 rounded text-[10px] font-medium pointer-events-none whitespace-nowrap shadow-xs ${
            imgDpi < 150
              ? 'bg-amber-600 text-white'
              : imgDpi > 450
              ? 'bg-indigo-600 text-white'
              : 'bg-slate-800 text-white'
          }`}
        >
          {formatNumberForLang(imgDpi, lang)} DPI
        </div>
      )}

      {/* Resize & Rotation Handles for single unlocked selection */}
      {isSingleSelected && !el.locked && !isEditing && (
        <>
          {HANDLES.map((h) => (
            <div
              key={h.id}
              onPointerDown={(e) => onResizeStart(e, h.id)}
              style={{
                ...h.style,
                cursor: h.cursor,
                width: 8 * invScale,
                height: 8 * invScale,
                borderWidth: 1.5 * invScale,
                marginLeft: h.id === 'n' || h.id === 's' ? -4 * invScale : undefined,
                marginTop: h.id === 'e' || h.id === 'w' ? -4 * invScale : undefined,
                top: h.id.startsWith('n') ? -4 * invScale : h.style.top,
                bottom: h.id.startsWith('s') ? -4 * invScale : h.style.bottom,
                left: h.id.endsWith('w') ? -4 * invScale : h.style.left,
                right: h.id.endsWith('e') ? -4 * invScale : h.style.right,
              }}
              className="absolute rounded-xs bg-white border-blue-600 shadow-xs z-50"
            />
          ))}

          {/* Rotation Handle */}
          <div
            onPointerDown={onRotateStart}
            style={{
              top: -24 * invScale,
              left: '50%',
              transform: `translateX(-50%) scale(${invScale})`,
              transformOrigin: 'center center',
            }}
            title={lang === 'fa' ? 'چرخش (Shift برای گام ۱۵ درجه)' : 'Rotate (Hold Shift for 15° snap)'}
            className="absolute w-5 h-5 rounded-full bg-white border border-blue-600 text-blue-600 flex items-center justify-center shadow-xs cursor-grab z-50"
          >
            <RotateCw className="w-2.5 h-2.5" />
          </div>
        </>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* Millimeter Ruler Component                                                 */
/* -------------------------------------------------------------------------- */

const RulerBar: React.FC<{
  axis: 'horizontal' | 'vertical';
  lengthMm: number;
  zoom: number;
}> = ({ axis, lengthMm, zoom }) => {
  const stepMm = zoom < 0.5 ? 20 : 10;
  const ticks: number[] = [];
  for (let m = 0; m <= lengthMm; m += stepMm) ticks.push(m);
  const totalPx = lengthMm * MM_TO_PX * zoom;

  if (axis === 'horizontal') {
    return (
      <div
        style={{ width: totalPx, left: 22 }}
        className="h-[22px] absolute top-0 bg-[var(--ps-surface)]/90 border-b border-[var(--ps-border)] overflow-hidden select-none text-[9px] text-[var(--ps-text-muted)]"
      >
        {ticks.map((m) => (
          <div
            key={m}
            style={{ left: m * MM_TO_PX * zoom }}
            className="absolute top-0 bottom-0 border-l border-slate-400/50 ps-0.5 leading-none pt-0.5"
          >
            {m}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      style={{ height: totalPx, top: 22 }}
      className="w-[22px] absolute left-0 bg-[var(--ps-surface)]/90 border-r border-[var(--ps-border)] overflow-hidden select-none text-[9px] text-[var(--ps-text-muted)]"
    >
      {ticks.map((m) => (
        <div
          key={m}
          style={{ top: m * MM_TO_PX * zoom }}
          className="absolute left-0 right-0 border-t border-slate-400/50 ps-0.5 leading-none pt-0.5"
        >
          {m}
        </div>
      ))}
    </div>
  );
};
