import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';

// Configure PDF.js worker via Vite-resolved URL
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

export const SourcePdfViewer: React.FC<{ url: string }> = ({ url }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [pageNum, setPageNum] = useState(1);
  const [numPages, setNumPages] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const render = async () => {
      try {
        setError(null);
        const task = pdfjsLib.getDocument(url);
        const pdf = await task.promise;
        if (cancelled) return;
        setNumPages(pdf.numPages);
        const page = await pdf.getPage(Math.min(pageNum, pdf.numPages));
        const viewport = page.getViewport({ scale: 0.9 });
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvasContext: ctx, viewport }).promise;
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'PDF preview error');
      }
    };
    void render();
    return () => {
      cancelled = true;
    };
  }, [url, pageNum]);

  if (error) {
    return <p className="text-[11px] text-amber-600">{error}</p>;
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-[var(--ps-text-muted)]">PDF.js Untouched Original Inspector</span>
        {numPages > 1 && (
          <div className="flex items-center gap-1.5">
            <button
              disabled={pageNum <= 1}
              onClick={() => setPageNum((p) => Math.max(1, p - 1))}
              className="px-2 py-0.5 rounded border border-[var(--ps-border)] disabled:opacity-40 cursor-pointer"
            >
              Prev
            </button>
            <span>
              {pageNum} / {numPages}
            </span>
            <button
              disabled={pageNum >= numPages}
              onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
              className="px-2 py-0.5 rounded border border-[var(--ps-border)] disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        )}
      </div>
      <div className="rounded-lg border border-[var(--ps-border)] bg-slate-100 dark:bg-slate-900 p-2 max-h-72 overflow-auto flex justify-center">
        <canvas ref={canvasRef} className="shadow-xs bg-white max-w-full h-auto" />
      </div>
    </div>
  );
};
