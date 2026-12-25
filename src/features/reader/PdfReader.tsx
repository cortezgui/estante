import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
} from 'lucide-react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { Spinner } from '../../components/Spinner';
import { normalizePdfPreferences } from '../../lib/preferences';
import { clamp, formatPercent } from '../../lib/utils';
import type { BookRecord, BookProgress, PdfPreferences } from '../../types';
import { describePdfError, loadPdfDocument } from '../import/pdf';
import { ReaderTopBar } from './ReaderTopBar';
import { useProgressSaver } from './useProgressSaver';

interface PdfReaderProps {
  book: BookRecord;
  blob: Blob;
  onExit: () => void;
}

const MAX_CANVAS_PIXELS = 14_000_000;
const ZOOM_MIN = 1;
const ZOOM_MAX = 3;
const ZOOM_STEP = 0.25;

export function PdfReader({ book, blob, onExit }: PdfReaderProps) {
  const initialPrefs = useMemo(() => normalizePdfPreferences(book.preferences.pdf), [book.preferences.pdf]);
  const initialPage = useMemo(() => {
    const saved = book.progress.currentPage;
    return typeof saved === 'number' && Number.isFinite(saved) && saved >= 1 ? Math.floor(saved) : 1;
  }, [book.progress.currentPage]);

  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(initialPage);
  const [prefs, setPrefs] = useState<PdfPreferences>(initialPrefs);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const [loadError, setLoadError] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [renderRetry, setRenderRetry] = useState(0);
  const [resumeNotice, setResumeNotice] = useState<number | null>(
    initialPage > 1 ? initialPage : null,
  );
  const [viewport, setViewport] = useState({ width: 0, height: 0 });

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const docRef = useRef<PDFDocumentProxy | null>(null);
  const { schedule: scheduleSave } = useProgressSaver(book.id);

  // Abre o documento PDF.
  useEffect(() => {
    let cancelled = false;
    let opened: PDFDocumentProxy | null = null;
    setLoadError(null);
    setDoc(null);
    void (async () => {
      try {
        const buffer = await blob.arrayBuffer();
        if (cancelled) return;
        opened = await loadPdfDocument(buffer);
        if (cancelled) {
          await opened.destroy().catch(() => undefined);
          return;
        }
        docRef.current = opened;
        setNumPages(opened.numPages);
        setPageNumber((current) => clamp(current, 1, opened!.numPages));
        setDoc(opened);
      } catch (error) {
        if (!cancelled) setLoadError(describePdfError(error));
      }
    })();
    return () => {
      cancelled = true;
      if (docRef.current === opened) docRef.current = null;
      if (opened) void opened.destroy().catch(() => undefined);
    };
  }, [blob, loadAttempt]);

  // Observa o tamanho da área de leitura para ajustar a página. O elemento só
  // existe depois que o documento é aberto, por isso o efeito depende de `doc`.
  useEffect(() => {
    if (!doc) return;
    const element = scrollRef.current;
    if (!element) return;
    let timer: number | null = null;
    const update = () => {
      const rect = element.getBoundingClientRect();
      const width = Math.round(rect.width);
      const height = Math.round(rect.height);
      if (width > 0 && height > 0) {
        setViewport((current) => (current.width === width && current.height === height ? current : { width, height }));
      }
    };
    update();
    const observer = new ResizeObserver(() => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(update, 90);
    });
    observer.observe(element);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [doc]);

  // Renderiza a página atual (uma por vez, para economizar memória no iPhone).
  useEffect(() => {
    if (!doc || viewport.width < 40 || viewport.height < 40) return;
    let cancelled = false;
    let task: RenderTask | null = null;

    const render = async () => {
      setRendering(true);
      setRenderError(null);
      try {
        const page = await doc.getPage(pageNumber);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const isSmall = viewport.width < 640;
        const padding = isSmall ? 12 : 28;
        const availableWidth = Math.max(120, viewport.width - padding * 2);
        const availableHeight = Math.max(120, viewport.height - padding * 2);
        const fitScale =
          prefs.fitMode === 'width'
            ? availableWidth / base.width
            : Math.min(availableWidth / base.width, availableHeight / base.height);
        const pageViewport = page.getViewport({ scale: Math.max(0.05, fitScale * prefs.zoom) });
        const cssWidth = pageViewport.width;
        const cssHeight = pageViewport.height;
        const canvas = canvasRef.current;
        if (!canvas) return;
        let outputScale = Math.min(window.devicePixelRatio || 1, 2);
        const requestedPixels = cssWidth * cssHeight * outputScale * outputScale;
        if (requestedPixels > MAX_CANVAS_PIXELS) {
          outputScale *= Math.sqrt(MAX_CANVAS_PIXELS / requestedPixels);
        }
        outputScale = Math.max(0.25, outputScale);
        canvas.width = Math.max(1, Math.floor(cssWidth * outputScale));
        canvas.height = Math.max(1, Math.floor(cssHeight * outputScale));
        canvas.style.width = `${cssWidth}px`;
        canvas.style.height = `${cssHeight}px`;
        const context = canvas.getContext('2d', { alpha: false });
        if (!context) throw new Error('Canvas indisponível');
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        if (cancelled) return;
        task = page.render({
          canvasContext: context,
          viewport: pageViewport,
          ...(Math.abs(outputScale - 1) > 0.001
            ? { transform: [outputScale, 0, 0, outputScale, 0, 0] as [number, number, number, number, number, number] }
            : {}),
        });
        await task.promise;
        if (!cancelled) setRendering(false);
      } catch (error) {
        if (cancelled) return;
        const name = error instanceof Error ? error.name : '';
        if (name === 'RenderingCancelledException') return;
        setRendering(false);
        setRenderError(describePdfError(error));
      }
    };
    void render();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, pageNumber, prefs.zoom, prefs.fitMode, viewport.width, viewport.height, renderRetry]);

  // Salva a página atual e o progresso.
  useEffect(() => {
    if (!doc || numPages < 1) return;
    const progress: BookProgress = {
      percentage: clamp(pageNumber / numPages, 0, 1),
      currentPage: pageNumber,
      totalPages: numPages,
      updatedAt: Date.now(),
    };
    scheduleSave({ progress }, 250);
  }, [doc, pageNumber, numPages, scheduleSave]);

  // Ao trocar de página ou ajuste, volta ao topo da página.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, left: 0 });
  }, [pageNumber, prefs.zoom, prefs.fitMode]);

  // Aviso de retomada.
  useEffect(() => {
    if (resumeNotice === null) return;
    const timer = window.setTimeout(() => setResumeNotice(null), 3600);
    return () => window.clearTimeout(timer);
  }, [resumeNotice]);

  const updatePrefs = useCallback(
    (patch: Partial<PdfPreferences>, delay = 120) => {
      const next: PdfPreferences = { ...prefsRef.current, ...patch };
      next.zoom = clamp(Math.round(next.zoom * 100) / 100, ZOOM_MIN, ZOOM_MAX);
      setPrefs(next);
      scheduleSave({ preferences: { ...book.preferences, pdf: next } }, delay);
    },
    [book.preferences, scheduleSave],
  );

  const goToPage = useCallback(
    (next: number) => {
      if (!doc) return;
      setPageNumber(clamp(Math.round(next), 1, doc.numPages));
    },
    [doc],
  );

  const changeZoom = useCallback(
    (nextZoom: number) => {
      updatePrefs({ zoom: clamp(Math.round(nextZoom * 100) / 100, ZOOM_MIN, ZOOM_MAX) });
    },
    [updatePrefs],
  );

  // Atalhos de teclado para computador.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown') {
        event.preventDefault();
        setPageNumber((current) => clamp(current + 1, 1, numPages || 1));
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        setPageNumber((current) => clamp(current - 1, 1, numPages || 1));
      } else if (event.key === 'Home') {
        event.preventDefault();
        setPageNumber(1);
      } else if (event.key === 'End') {
        event.preventDefault();
        setPageNumber(numPages || 1);
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        changeZoom(prefsRef.current.zoom + ZOOM_STEP);
      } else if (event.key === '-' || event.key === '_') {
        event.preventDefault();
        changeZoom(prefsRef.current.zoom - ZOOM_STEP);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [numPages, changeZoom]);

  const percent = numPages > 0 ? pageNumber / numPages : 0;
  const fitLabel = prefs.fitMode === 'width' ? 'Largura' : 'Página inteira';

  return (
    <div className="reader-shell pdf-reader" data-testid="pdf-reader">
      <ReaderTopBar
        title={book.title}
        subtitle={`PDF${book.author ? ` · ${book.author}` : ''}`}
        onBack={onExit}
      />

      <main className="reader-main">
        {loadError ? (
          <div className="reader-error" role="alert">
            <span className="reader-error-icon" aria-hidden="true">
              <AlertCircle size={28} />
            </span>
            <h2>Não foi possível abrir este PDF</h2>
            <p>{loadError}</p>
            <div className="reader-error-actions">
              <button type="button" className="btn btn-primary" onClick={onExit}>
                <ArrowLeftRight size={17} aria-hidden="true" />
                Voltar à biblioteca
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setLoadAttempt((value) => value + 1)}>
                <RotateCcw size={17} aria-hidden="true" />
                Tentar novamente
              </button>
            </div>
          </div>
        ) : !doc ? (
          <div className="reader-status">
            <Spinner size={30} label="Abrindo PDF…" />
          </div>
        ) : (
          <>
            <div className="pdf-scroll" ref={scrollRef} data-testid="pdf-scroll">
              <div className="pdf-stage">
                <div className="pdf-canvas-wrap">
                  <canvas
                    ref={canvasRef}
                    className="pdf-canvas"
                    aria-label={`Página ${pageNumber} de ${numPages} do PDF ${book.title}`}
                    data-testid="pdf-canvas"
                  />
                  {rendering ? (
                    <div className="pdf-rendering" aria-hidden="true">
                      <Spinner size={22} light />
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
            {renderError ? (
              <div className="render-error" role="alert">
                <AlertCircle size={18} aria-hidden="true" />
                <span>{renderError}</span>
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  onClick={() => setRenderRetry((value) => value + 1)}
                >
                  Tentar novamente
                </button>
              </div>
            ) : null}
            {resumeNotice !== null ? (
              <div className="reader-notice" role="status">
                <RotateCcw size={15} aria-hidden="true" />
                Retomado da página {resumeNotice}
              </div>
            ) : null}
          </>
        )}
      </main>

      {doc ? (
        <footer className="reader-bottombar">
          <div className="reader-control-row">
            <div className="segmented-control compact" role="group" aria-label="Ajuste da página">
              <button
                type="button"
                className={prefs.fitMode === 'width' ? 'is-active' : ''}
                onClick={() => updatePrefs({ fitMode: 'width' })}
                aria-pressed={prefs.fitMode === 'width'}
                title="Ajustar à largura"
              >
                <ArrowLeftRight size={15} aria-hidden="true" />
                Largura
              </button>
              <button
                type="button"
                className={prefs.fitMode === 'page' ? 'is-active' : ''}
                onClick={() => updatePrefs({ fitMode: 'page' })}
                aria-pressed={prefs.fitMode === 'page'}
                title="Ver página inteira"
              >
                <Maximize2 size={15} aria-hidden="true" />
                Página
              </button>
            </div>
            <div className="zoom-control" role="group" aria-label="Zoom">
              <button
                type="button"
                onClick={() => changeZoom(prefs.zoom - ZOOM_STEP)}
                disabled={prefs.zoom <= ZOOM_MIN}
                aria-label="Diminuir zoom"
              >
                <Minus size={18} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="zoom-value"
                onClick={() => changeZoom(1)}
                aria-label={`Zoom de ${Math.round(prefs.zoom * 100)} por cento. Toque para restaurar 100%`}
                title="Restaurar zoom"
              >
                {Math.round(prefs.zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => changeZoom(prefs.zoom + ZOOM_STEP)}
                disabled={prefs.zoom >= ZOOM_MAX}
                aria-label="Aumentar zoom"
              >
                <Plus size={18} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="page-nav-row">
            <button
              type="button"
              className="reader-icon-btn"
              onClick={() => goToPage(pageNumber - 1)}
              disabled={pageNumber <= 1}
              aria-label="Página anterior"
            >
              <ChevronLeft size={24} aria-hidden="true" />
            </button>
            <div className="page-slider-wrap">
              <div className="page-slider-label">
                <span data-testid="pdf-page-label">
                  Página {pageNumber} de {numPages}
                </span>
                <span>
                  {formatPercent(percent)} · {fitLabel}
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={Math.max(1, numPages)}
                step={1}
                value={pageNumber}
                onChange={(event) => goToPage(Number(event.target.value))}
                aria-label="Ir para página"
                data-testid="pdf-slider"
              />
            </div>
            <button
              type="button"
              className="reader-icon-btn"
              onClick={() => goToPage(pageNumber + 1)}
              disabled={pageNumber >= numPages}
              aria-label="Próxima página"
              data-testid="pdf-next"
            >
              <ChevronRight size={24} aria-hidden="true" />
            </button>
          </div>
        </footer>
      ) : null}
    </div>
  );
}
