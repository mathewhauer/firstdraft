import { useEffect, useRef, useState } from "react";
import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import {
  GlobalWorkerOptions,
  getDocument,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type RenderTask,
} from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfViewerProps {
  url: string;
  fileName?: string | null;
}

interface PageCanvasProps {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
}

function PdfPageCanvas({ pdf, pageNumber, scale }: PageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    let renderTask: RenderTask | null = null;
    let pageRef: PDFPageProxy | null = null;

    const renderPage = async () => {
      try {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        pageRef = page;

        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale });
        const outputViewport = page.getViewport({ scale: scale * dpr });

        canvas.width = Math.floor(outputViewport.width);
        canvas.height = Math.floor(outputViewport.height);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        renderTask = page.render({
          canvas,
          canvasContext: ctx,
          viewport: outputViewport,
        });
        await renderTask.promise;
      } catch (err) {
        if (!cancelled && (err as { name?: string })?.name !== "RenderingCancelledException") {
          console.error(`Failed to render PDF page ${pageNumber}:`, err);
        }
      }
    };

    void renderPage();

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // Ignore cancel errors
        }
      }
      if (pageRef) {
        pageRef.cleanup();
      }
    };
  }, [pdf, pageNumber, scale]);

  return (
    <div className="pdf-page-sheet" data-page-number={pageNumber}>
      <canvas ref={canvasRef} className="pdf-page-canvas" />
    </div>
  );
}

export function PdfViewer({ url, fileName }: PdfViewerProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [basePageWidth, setBasePageWidth] = useState(612);
  const [containerWidth, setContainerWidth] = useState(680);
  const [zoomMode, setZoomMode] = useState<"fit" | "manual">("fit");
  const [manualScale, setManualScale] = useState(1.15);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Track container width for automatic Fit-Width sizing when dragging split pane
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const updateWidth = () => {
      setContainerWidth(Math.max(260, el.clientWidth - 40));
    };
    updateWidth();

    const observer = new ResizeObserver(() => updateWidth());
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const activeTaskRef = useRef<ReturnType<typeof getDocument> | null>(null);

  // Load PDF document while preserving scroll position across recompiles
  useEffect(() => {
    let cancelled = false;
    const savedScrollTop = scrollRef.current?.scrollTop ?? 0;
    const loadingTask = getDocument({ url, withCredentials: false });

    setLoading(true);
    setLoadError(null);

    loadingTask.promise
      .then(async (doc) => {
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        const firstPage = await doc.getPage(1);
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        const vp = firstPage.getViewport({ scale: 1 });
        setBasePageWidth(vp.width || 612);
        setNumPages(doc.numPages);

        const previousTask = activeTaskRef.current;
        activeTaskRef.current = loadingTask;
        setPdfDoc(doc);
        setLoading(false);

        if (previousTask && previousTask !== loadingTask) {
          void previousTask.destroy();
        }

        requestAnimationFrame(() => {
          if (scrollRef.current && savedScrollTop > 0) {
            scrollRef.current.scrollTop = savedScrollTop;
          }
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : "Failed to load compiled PDF.");
        setLoading(false);
      });

    return () => {
      cancelled = true;
      if (activeTaskRef.current !== loadingTask) {
        void loadingTask.destroy();
      }
    };
  }, [url]);

  // Destroy active loading task on final unmount
  useEffect(() => {
    return () => {
      if (activeTaskRef.current) {
        void activeTaskRef.current.destroy();
        activeTaskRef.current = null;
      }
    };
  }, []);

  const computedScale =
    zoomMode === "fit"
      ? Math.max(0.5, Math.min(2.2, containerWidth / basePageWidth))
      : manualScale;

  const handleScroll = () => {
    const container = scrollRef.current;
    if (!container) return;
    const sheets = container.querySelectorAll<HTMLElement>(".pdf-page-sheet");
    const midpoint = container.scrollTop + container.clientHeight * 0.35;
    for (const sheet of sheets) {
      const top = sheet.offsetTop;
      const bottom = top + sheet.offsetHeight;
      if (midpoint >= top && midpoint <= bottom) {
        const pageNum = Number(sheet.dataset.pageNumber);
        if (Number.isFinite(pageNum) && pageNum > 0) {
          setCurrentPage(pageNum);
        }
        break;
      }
    }
  };

  const zoomOut = () => {
    setZoomMode("manual");
    setManualScale(Math.max(0.5, Number((computedScale - 0.15).toFixed(2))));
  };

  const zoomIn = () => {
    setZoomMode("manual");
    setManualScale(Math.min(2.5, Number((computedScale + 0.15).toFixed(2))));
  };

  const fitWidth = () => {
    setZoomMode("fit");
  };

  if (loadError) {
    return (
      <div className="ol-pdf-empty">
        <h2>Could Not Preview PDF</h2>
        <p>{loadError}</p>
      </div>
    );
  }

  return (
    <div className="pdf-viewer-root" aria-label={`PDF preview for ${fileName ?? "document"}`}>
      <div ref={scrollRef} className="pdf-scroll-area" onScroll={handleScroll}>
        {pdfDoc ? (
          <div className="pdf-pages-column">
            {Array.from({ length: numPages }, (_, idx) => (
              <PdfPageCanvas
                key={`${pdfDoc.fingerprints[0] ?? url}-${idx + 1}`}
                pdf={pdfDoc}
                pageNumber={idx + 1}
                scale={computedScale}
              />
            ))}
          </div>
        ) : (
          <div className="pdf-loading-label">Rendering PDF pages…</div>
        )}
      </div>

      {/* Compact Overleaf-style floating zoom & page pill (zero browser sidebar) */}
      <div className="pdf-floating-controls" role="toolbar" aria-label="PDF zoom and page controls">
        <span className="pdf-page-counter">
          {numPages > 0 ? `${currentPage} / ${numPages}` : loading ? "…" : "0"}
        </span>
        <span className="pdf-pill-sep" aria-hidden="true" />
        <button
          type="button"
          className="pdf-pill-btn"
          aria-label="Zoom out"
          onClick={zoomOut}
        >
          <ZoomOut size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="pdf-pill-btn pdf-pill-pct"
          aria-label="Fit PDF to pane width"
          aria-pressed={zoomMode === "fit"}
          onClick={fitWidth}
        >
          {zoomMode === "fit" ? "Fit" : `${Math.round(computedScale * 100)}%`}
        </button>
        <button
          type="button"
          className="pdf-pill-btn"
          aria-label="Zoom in"
          onClick={zoomIn}
        >
          <ZoomIn size={14} aria-hidden="true" />
        </button>
        {zoomMode !== "fit" ? (
          <button
            type="button"
            className="pdf-pill-btn"
            aria-label="Reset to fit width"
            onClick={fitWidth}
          >
            <Maximize2 size={13} aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
