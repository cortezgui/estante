import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Eye,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Highlighter,
} from 'lucide-react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { Spinner } from '../../components/Spinner';
import {
  deleteAnnotation,
  deleteBookmark,
  deleteHighlight,
  listAnnotations,
  listBookmarks,
  listHighlights,
  saveAnnotation,
  saveBookmark,
  saveHighlight,
} from '../../db/database';
import {
  resolveComicPreferences,
  resolveEpubPreferences,
  resolvePdfPreferences,
} from '../../lib/preferences';
import { clamp, createId, formatDuration, formatPercent } from '../../lib/utils';
import {
  HIGHLIGHT_COLORS,
  type AnnotationRecord,
  type BookRecord,
  type BookmarkRecord,
  type BookProgress,
  type GestureSettings,
  type GlobalReaderSettings,
  type HighlightColor,
  type HighlightRecord,
  type PdfPreferences,
} from '../../types';
import { describePdfError, loadPdfDocument } from '../import/pdf';
import { ReaderNotesSheet } from './ReaderNotesSheet';
import { ReaderSettingsSheet } from './ReaderSettingsSheet';
import { ReaderTopBar } from './ReaderTopBar';
import { estimateRemainingMs } from './readingStats';
import { useProgressSaver } from './useProgressSaver';
import { useMotionPreference } from './useMotionPreference';
import { useReaderGestures } from './useReaderGestures';
import { useReadingSession } from './useReadingSession';

interface PdfReaderProps {
  book: BookRecord;
  blob: Blob;
  onExit: () => void;
  globalSettings: GlobalReaderSettings;
  onUpdateGlobalSettings: (patch: Partial<GlobalReaderSettings>) => Promise<void> | void;
}

type PdfSettings = ReturnType<typeof resolvePdfPreferences>;
type NotesTab = 'bookmarks' | 'highlights' | 'notes' | 'stats';

const MAX_CANVAS_PIXELS = 14_000_000;
const ZOOM_MIN = 1;
const ZOOM_MAX = 3;
const ZOOM_STEP = 0.25;
const SPREAD_MIN_WIDTH = 820;
const DEFAULT_EPUB = resolveEpubPreferences(undefined);
const DEFAULT_COMIC = resolveComicPreferences(undefined);

function pdfFilterStyle(filter: PdfSettings['colorFilter']): string | undefined {
  switch (filter) {
    case 'sepia':
      return 'sepia(0.45) contrast(0.95) brightness(1.02)';
    case 'gray':
      return 'grayscale(1) contrast(1.04)';
    case 'night':
      return 'invert(0.92) hue-rotate(180deg) contrast(0.92)';
    default:
      return undefined;
  }
}

function computePdfScale(
  baseWidth: number,
  baseHeight: number,
  boxWidth: number,
  boxHeight: number,
  prefs: PdfSettings,
): number {
  let scale: number;
  switch (prefs.fitMode) {
    case 'page':
      scale = Math.min(boxWidth / baseWidth, boxHeight / baseHeight);
      break;
    case 'height':
      scale = boxHeight / baseHeight;
      break;
    case 'custom':
      scale = 1;
      break;
    case 'width':
    default:
      scale = boxWidth / baseWidth;
      break;
  }
  return Math.max(0.05, scale * prefs.zoom);
}

interface PdfCanvasPageProps {
  doc: PDFDocumentProxy;
  pageNumber: number;
  boxWidth: number;
  boxHeight: number;
  prefs: PdfSettings;
  testId?: string;
  lazy?: boolean;
  scrollRootRef?: React.RefObject<HTMLDivElement | null>;
  aspectRatio?: number;
  slotRef?: (element: HTMLDivElement | null) => void;
  onError: (message: string) => void;
}

function PdfCanvasPage({
  doc,
  pageNumber,
  boxWidth,
  boxHeight,
  prefs,
  testId,
  lazy = false,
  scrollRootRef,
  aspectRatio = 0.707,
  slotRef,
  onError,
}: PdfCanvasPageProps) {
  const holderRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [near, setNear] = useState(!lazy);
  const [rendering, setRendering] = useState(true);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const { fitMode, zoom, rotation, colorFilter, maxWidth } = prefs;

  useEffect(() => {
    if (!lazy) {
      setNear(true);
      return;
    }
    const element = holderRef.current;
    if (!element) return;
    setNear(false);
    const root = scrollRootRef?.current ?? null;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) setNear(entry.isIntersecting);
      },
      { root, rootMargin: '140% 0px 140% 0px', threshold: 0.01 },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [lazy, scrollRootRef]);

  const effectiveWidth =
    boxWidth > 0
      ? boxWidth
      : holderRef.current?.clientWidth || 320;

  useEffect(() => {
    if (!near || !doc || effectiveWidth < 40 || boxHeight < 40) return;
    let cancelled = false;
    let task: RenderTask | null = null;

    const render = async () => {
      setRendering(true);
      try {
        const page = await doc.getPage(pageNumber);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1, rotation });
        const scale = computePdfScale(base.width, base.height, effectiveWidth, boxHeight, prefs);
        const pageViewport = page.getViewport({ scale, rotation });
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
        setSize({ width: cssWidth, height: cssHeight });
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
        onError(describePdfError(error));
      }
    };
    void render();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [near, doc, pageNumber, effectiveWidth, boxHeight, fitMode, zoom, rotation, prefs, onError]);

  // Libera o buffer do canvas fora da tela para não acumular memória em livros grandes.
  useEffect(() => {
    if (near) return;
    const canvas = canvasRef.current;
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }, [near]);

  const slotWidthStyle = maxWidth > 0 ? Math.min(effectiveWidth, maxWidth) : undefined;

  return (
    <div
      ref={(element) => {
        holderRef.current = element;
        slotRef?.(element);
      }}
      className={`pdf-canvas-wrap ${near ? '' : 'is-placeholder'}`}
      style={
        near
          ? size.width > 0
            ? { width: size.width, height: size.height }
            : slotWidthStyle
              ? { width: slotWidthStyle }
              : undefined
          : {
              width: slotWidthStyle ?? '100%',
              aspectRatio: `${Math.max(0.2, 1 / aspectRatio)}`,
              maxWidth: '100%',
            }
      }
      data-page-number={pageNumber}
    >
      <canvas
        ref={canvasRef}
        className="pdf-canvas"
        style={{ filter: pdfFilterStyle(colorFilter) }}
        aria-label={`Página ${pageNumber} do PDF`}
        data-testid={testId}
        data-page-number={pageNumber}
      />
      {rendering && near ? (
        <div className="pdf-rendering" aria-hidden="true">
          <Spinner size={22} />
        </div>
      ) : null}
    </div>
  );
}

function PdfTextContent({
  doc,
  pageNumber,
  zoom,
}: {
  doc: PDFDocumentProxy;
  pageNumber: number;
  zoom: number;
}) {
  const [lines, setLines] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLines(null);
    setError(null);
    void (async () => {
      try {
        const page = await doc.getPage(pageNumber);
        if (cancelled) return;
        const content = await page.getTextContent();
        if (cancelled) return;
        let text = '';
        for (const item of content.items) {
          const part = item as { str?: string; hasEOL?: boolean };
          if (typeof part.str === 'string') text += part.str;
          if (part.hasEOL) text += '\n';
        }
        const parsed = text
          .split(/\n+/)
          .map((line) => line.replace(/\s+/g, ' ').trim())
          .filter((line) => line.length > 0);
        setLines(parsed);
      } catch (err) {
        if (!cancelled) setError(describePdfError(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [doc, pageNumber]);

  if (error) {
    return (
      <div className="pdf-text-empty" role="alert">
        <AlertCircle size={22} aria-hidden="true" />
        <p>{error}</p>
      </div>
    );
  }
  if (lines === null) {
    return (
      <div className="pdf-text-empty">
        <Spinner size={24} label="Extraindo texto da página…" />
      </div>
    );
  }
  if (lines.length === 0) {
    return (
      <div className="pdf-text-empty">
        <p>
          Nenhuma camada de texto foi encontrada nesta página. O PDF pode ser digitalizado como imagem; nesse caso,
          volte ao modo visual para ler a página.
        </p>
      </div>
    );
  }
  return (
    <div className="pdf-text-content" style={{ fontSize: `${16 * zoom}px` }} data-testid="pdf-text-content">
      {lines.map((line, index) => (
        <p key={`${index}-${line.slice(0, 24)}`}>{line}</p>
      ))}
    </div>
  );
}

export function PdfReader({ book, blob, onExit, globalSettings, onUpdateGlobalSettings }: PdfReaderProps) {
  const initialPrefs = useMemo(
    () => resolvePdfPreferences(book.preferences.pdf ?? globalSettings.pdf),
    [book.preferences.pdf, globalSettings.pdf],
  );
  const initialPage = useMemo(() => {
    const saved = book.progress.currentPage;
    return typeof saved === 'number' && Number.isFinite(saved) && saved >= 1 ? Math.floor(saved) : 1;
  }, [book.progress.currentPage]);

  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(initialPage);
  const pageNumberRef = useRef(pageNumber);
  pageNumberRef.current = pageNumber;
  const [prefs, setPrefs] = useState<PdfSettings>(initialPrefs);
  useMotionPreference(prefs.animations);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const [gestures, setGestures] = useState<GestureSettings>(globalSettings.gestures);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [renderRetry, setRenderRetry] = useState(0);
  const [resumeNotice, setResumeNotice] = useState<number | null>(initialPage > 1 ? initialPage : null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [sheet, setSheet] = useState<'settings' | 'notes' | null>(null);
  const [notesTab, setNotesTab] = useState<NotesTab>('bookmarks');
  const [controlsVisible, setControlsVisible] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [pageAspect, setPageAspect] = useState(0.707);
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [highlights, setHighlights] = useState<HighlightRecord[]>([]);
  const [annotations, setAnnotations] = useState<AnnotationRecord[]>([]);
  const [selectedText, setSelectedText] = useState('');
  const [highlightColor, setHighlightColor] = useState<HighlightColor>('amarelo');

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const docRef = useRef<PDFDocumentProxy | null>(null);
  const verticalAnchorRef = useRef<number | null>(null);
  const verticalRafRef = useRef<number | null>(null);
  const slotRefs = useRef<Array<HTMLDivElement | null>>([]);
  const { schedule: scheduleSave } = useProgressSaver(book.id);
  const session = useReadingSession(book.id);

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
        try {
          const first = await opened.getPage(1);
          if (!cancelled) {
            const base = first.getViewport({ scale: 1 });
            setPageAspect(base.width / base.height);
          }
        } catch {
          // Mantém a proporção padrão.
        }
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

  // Dados de leitura do livro.
  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      listBookmarks(book.id),
      listHighlights(book.id),
      listAnnotations(book.id),
    ])
      .then(([bookmarkList, highlightList, annotationList]) => {
        if (cancelled) return;
        setBookmarks(bookmarkList);
        setHighlights(highlightList);
        setAnnotations(annotationList);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [book.id]);

  // Tela cheia real quando suportada (iPhone Safari não expõe a API).
  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // Mede a área de leitura.
  useEffect(() => {
    if (!doc) return;
    const element = mainRef.current;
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

  useEffect(() => {
    if (resumeNotice === null) return;
    const timer = window.setTimeout(() => setResumeNotice(null), 3600);
    return () => window.clearTimeout(timer);
  }, [resumeNotice]);

  useEffect(() => {
    if (renderError === null) return;
    const timer = window.setTimeout(() => setRenderError(null), 5000);
    return () => window.clearTimeout(timer);
  }, [renderError]);

  const updatePrefs = useCallback(
    (patch: Partial<PdfPreferences>, delay = 150) => {
      const next = resolvePdfPreferences({ ...prefsRef.current, ...patch });
      prefsRef.current = next;
      setPrefs(next);
      scheduleSave({ preferences: { ...book.preferences, pdf: next } }, delay);
    },
    [book.preferences, scheduleSave],
  );

  const scrollToPage = useCallback((target: number) => {
    const root = scrollRef.current;
    const element = slotRefs.current[target - 1];
    if (!root || !element) return;
    const top = element.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - 8;
    root.scrollTo({ top: Math.max(0, top), behavior: 'auto' });
  }, []);

  // Ao trocar de layout/zoom/rotação, preserva a página atual.
  useEffect(() => {
    if (!doc) return;
    if (prefs.layout === 'vertical') {
      const target = pageNumberRef.current;
      verticalAnchorRef.current = target;
      const root = scrollRef.current;
      if (!root) return;
      const align = () => scrollToPage(target);
      const release = () => {
        verticalAnchorRef.current = null;
      };
      align();
      const raf = window.requestAnimationFrame(align);
      const timer = window.setTimeout(() => {
        align();
        verticalAnchorRef.current = null;
      }, 220);
      root.addEventListener('touchstart', release, { passive: true });
      root.addEventListener('wheel', release, { passive: true });
      root.addEventListener('pointerdown', release);
      return () => {
        window.cancelAnimationFrame(raf);
        window.clearTimeout(timer);
        root.removeEventListener('touchstart', release);
        root.removeEventListener('wheel', release);
        root.removeEventListener('pointerdown', release);
      };
    }
    scrollRef.current?.scrollTo({ top: 0, left: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, prefs.layout, prefs.zoom, prefs.fitMode, prefs.rotation, scrollToPage]);

  const goToPage = useCallback(
    (next: number) => {
      if (!doc) return;
      const clamped = clamp(Math.round(next), 1, doc.numPages);
      const vertical = prefsRef.current.layout === 'vertical';
      if (vertical) verticalAnchorRef.current = clamped;
      setPageNumber(clamped);
      if (vertical) {
        window.requestAnimationFrame(() => scrollToPage(clamped));
        window.setTimeout(() => {
          if (verticalAnchorRef.current === clamped) verticalAnchorRef.current = null;
        }, 420);
      } else if (!prefsRef.current.textMode) {
        // Em modo texto a rolagem também volta ao topo.
        scrollRef.current?.scrollTo({ top: 0, left: 0 });
      } else {
        scrollRef.current?.scrollTo({ top: 0, left: 0 });
      }
    },
    [doc, scrollToPage],
  );

  const handleHorizontalScroll = useCallback(() => {
    if (prefsRef.current.layout !== 'vertical') return;
    if (verticalAnchorRef.current !== null) return;
    if (!doc) return;
    if (verticalRafRef.current !== null) return;
    verticalRafRef.current = window.requestAnimationFrame(() => {
      verticalRafRef.current = null;
      const root = scrollRef.current;
      if (!root || prefsRef.current.layout !== 'vertical') return;
      const rootRect = root.getBoundingClientRect();
      const focusY = rootRect.top + rootRect.height * 0.38;
      let bestPage = 1;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let index = 0; index < slotRefs.current.length; index += 1) {
        const element = slotRefs.current[index];
        if (!element) continue;
        const rect = element.getBoundingClientRect();
        if (rect.top <= focusY && rect.bottom >= focusY) {
          bestPage = index + 1;
          bestDistance = 0;
          break;
        }
        const distance = Math.min(Math.abs(rect.top - focusY), Math.abs(rect.bottom - focusY));
        if (distance < bestDistance) {
          bestDistance = distance;
          bestPage = index + 1;
        }
      }
      if (bestDistance < Number.POSITIVE_INFINITY) {
        setPageNumber((current) => (current === bestPage ? current : clamp(bestPage, 1, doc.numPages)));
      }
    });
  }, [doc]);

  useEffect(() => {
    return () => {
      if (verticalRafRef.current !== null) window.cancelAnimationFrame(verticalRafRef.current);
    };
  }, []);

  // Detecta texto selecionado no modo texto experimental para permitir destaques.
  useEffect(() => {
    if (!prefs.textMode) {
      setSelectedText('');
      return;
    }
    const onSelectionChange = () => {
      const selection = window.getSelection?.();
      const text = selection ? selection.toString().replace(/\s+/g, ' ').trim() : '';
      if (!text || !selection || selection.rangeCount === 0) {
        setSelectedText('');
        return;
      }
      const anchorNode = selection.anchorNode;
      const container = scrollRef.current?.querySelector('.pdf-text-content');
      if (anchorNode && container && (container === anchorNode || container.contains(anchorNode))) {
        setSelectedText(text.slice(0, 4000));
      } else {
        setSelectedText('');
      }
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => document.removeEventListener('selectionchange', onSelectionChange);
  }, [prefs.textMode, pageNumber]);

  const changeZoom = useCallback(
    (nextZoom: number) => {
      updatePrefs({ zoom: clamp(Math.round(nextZoom * 100) / 100, ZOOM_MIN, ZOOM_MAX) });
    },
    [updatePrefs],
  );

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      const element = document.documentElement;
      if (typeof element.requestFullscreen === 'function') {
        await element.requestFullscreen();
        setControlsVisible(false);
      } else {
        // iPhone Safari não oferece tela cheia para elementos: modo imersivo.
        setControlsVisible(false);
      }
    } catch {
      setControlsVisible((value) => !value);
    }
  }, []);

  const showControls = useCallback(() => setControlsVisible(true), []);

  const handleSwipeNavigate = useCallback(
    (direction: 'prev' | 'next') => {
      if (!doc) return;
      const step =
        prefsRef.current.layout === 'single' &&
        prefsRef.current.spread === 'double' &&
        viewport.width >= SPREAD_MIN_WIDTH
          ? 2
          : 1;
      goToPage(pageNumberRef.current + (direction === 'next' ? step : -step));
    },
    [doc, goToPage, viewport.width],
  );

  useReaderGestures(scrollRef, Boolean(doc) && prefs.layout !== 'vertical' && !prefs.textMode, {
    gestures,
    zoom: prefs.zoom,
    minZoom: ZOOM_MIN,
    maxZoom: ZOOM_MAX,
    zoomEnabled: true,
    swipeEnabled: true,
    onZoom: changeZoom,
    onNavigate: handleSwipeNavigate,
    onTapCenter: () => setControlsVisible((value) => !value),
  });

  useReaderGestures(scrollRef, Boolean(doc) && prefs.layout === 'vertical' && !prefs.textMode, {
    gestures,
    zoom: prefs.zoom,
    minZoom: ZOOM_MIN,
    maxZoom: ZOOM_MAX,
    zoomEnabled: true,
    swipeEnabled: false,
    tapNavigationEnabled: true,
    onZoom: changeZoom,
    onNavigate: handleSwipeNavigate,
    onTapCenter: () => setControlsVisible((value) => !value),
  });

  // Atalhos de teclado para computador.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (sheet !== null) return;
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown') {
        event.preventDefault();
        handleSwipeNavigate('next');
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        handleSwipeNavigate('prev');
      } else if (event.key === 'Home') {
        event.preventDefault();
        goToPage(1);
      } else if (event.key === 'End') {
        event.preventDefault();
        goToPage(numPages || 1);
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        changeZoom(prefsRef.current.zoom + ZOOM_STEP);
      } else if (event.key === '-' || event.key === '_') {
        event.preventDefault();
        changeZoom(prefsRef.current.zoom - ZOOM_STEP);
      } else if (event.key === 'f' || event.key === 'F') {
        event.preventDefault();
        void toggleFullscreen();
      } else if (event.key === 'h' || event.key === 'H') {
        event.preventDefault();
        setControlsVisible((value) => !value);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [numPages, changeZoom, goToPage, handleSwipeNavigate, sheet, toggleFullscreen]);

  // --------------------------------------------------------------- Anotações
  const refreshBookmarks = useCallback(async () => {
    setBookmarks(await listBookmarks(book.id));
  }, [book.id]);

  const currentLabel = `Página ${pageNumber}`;
  const percent = numPages > 0 ? pageNumber / numPages : 0;
  const remainingMs = useMemo(
    () => estimateRemainingMs(percent, session.totalWithCurrentMs),
    [percent, session.totalWithCurrentMs],
  );

  const handleAddBookmark = useCallback(
    (input: { label: string; note?: string }) => {
      const bookmark: BookmarkRecord = {
        id: createId(),
        bookId: book.id,
        label: input.label,
        ...(input.note ? { note: input.note } : {}),
        createdAt: Date.now(),
        page: pageNumberRef.current,
        percentage: numPages > 0 ? clamp(pageNumberRef.current / numPages, 0, 1) : 0,
      };
      void saveBookmark(bookmark).then(refreshBookmarks).catch(() => setRenderError('Não foi possível salvar o marcador.'));
    },
    [book.id, numPages, refreshBookmarks],
  );

  const handleDeleteBookmark = useCallback(
    (id: string) => {
      void deleteBookmark(id).then(refreshBookmarks).catch(() => undefined);
    },
    [refreshBookmarks],
  );

  const handleGoToBookmark = useCallback(
    (bookmark: BookmarkRecord) => {
      if (typeof bookmark.page === 'number') goToPage(bookmark.page);
    },
    [goToPage],
  );

  const handleDeleteHighlight = useCallback(
    (id: string) => {
      setHighlights((current) => current.filter((item) => item.id !== id));
      setAnnotations((current) => current.filter((item) => item.highlightId !== id));
      void deleteHighlight(id).catch(() => undefined);
    },
    [],
  );

  const handleGoToHighlight = useCallback(
    (highlight: HighlightRecord) => {
      if (typeof highlight.page === 'number') goToPage(highlight.page);
    },
    [goToPage],
  );

  const saveSelectedHighlight = useCallback(() => {
    const text = selectedText.trim();
    if (!text) return;
    const now = Date.now();
    const highlight: HighlightRecord = {
      id: createId(),
      bookId: book.id,
      page: pageNumberRef.current,
      text,
      color: highlightColor,
      createdAt: now,
      updatedAt: now,
    };
    setHighlights((current) => [highlight, ...current]);
    setSelectedText('');
    window.getSelection?.()?.removeAllRanges();
    void saveHighlight(highlight).catch(() => undefined);
    setNotesTab('notes');
    setSheet('notes');
  }, [book.id, highlightColor, selectedText]);

  const handleAddAnnotation = useCallback(
    (highlightId: string, text: string) => {
      const now = Date.now();
      const annotation: AnnotationRecord = {
        id: createId(),
        bookId: book.id,
        highlightId,
        text,
        createdAt: now,
        updatedAt: now,
      };
      setAnnotations((current) => [annotation, ...current]);
      void saveAnnotation(annotation).catch(() => undefined);
    },
    [book.id],
  );

  const handleUpdateAnnotation = useCallback((id: string, text: string) => {
    setAnnotations((current) => {
      const next = current.map((item) => (item.id === id ? { ...item, text, updatedAt: Date.now() } : item));
      const changed = next.find((item) => item.id === id);
      if (changed) void saveAnnotation(changed).catch(() => undefined);
      return next;
    });
  }, []);

  const handleDeleteAnnotation = useCallback((id: string) => {
    setAnnotations((current) => current.filter((item) => item.id !== id));
    void deleteAnnotation(id).catch(() => undefined);
  }, []);

  const handleChangeGestures = useCallback(
    (patch: Partial<GestureSettings>) => {
      const next = { ...gestures, ...patch };
      setGestures(next);
      void onUpdateGlobalSettings({ gestures: next });
    },
    [gestures, onUpdateGlobalSettings],
  );

  const margin = prefs.margin;
  const contentWidth = Math.max(100, viewport.width - margin * 2);
  const contentHeight = Math.max(100, viewport.height - margin * 2);
  const twoPageActive =
    prefs.layout === 'single' &&
    prefs.spread === 'double' &&
    !prefs.textMode &&
    viewport.width >= SPREAD_MIN_WIDTH &&
    numPages > 1;
  const secondaryPage = twoPageActive && pageNumber < numPages ? pageNumber + 1 : null;
  const spreadGap = prefs.pageGap;
  const pageBoxWidth = secondaryPage ? Math.max(100, (contentWidth - spreadGap) / 2) : contentWidth;
  const step = twoPageActive ? 2 : 1;
  const fitLabel =
    prefs.fitMode === 'width'
      ? 'Largura'
      : prefs.fitMode === 'height'
        ? 'Altura'
        : prefs.fitMode === 'page'
          ? 'Página'
          : 'Tamanho personalizado';
  const verticalSlotWidth =
    prefs.maxWidth > 0 ? Math.min(contentWidth, prefs.maxWidth) : contentWidth;
  const rotatedAspect = prefs.rotation === 90 || prefs.rotation === 270 ? 1 / pageAspect : pageAspect;

  const openNotes = (tab: NotesTab) => {
    setNotesTab(tab);
    setSheet('notes');
  };

  return (
    <div
      className={`reader-shell pdf-reader ${controlsVisible ? '' : 'controls-hidden'}`}
      data-testid="pdf-reader"
    >
      {controlsVisible ? (
        <ReaderTopBar
          title={book.title}
          subtitle={`PDF${book.author ? ` · ${book.author}` : ''}`}
          onBack={onExit}
          actions={
            <>
              <button
                type="button"
                className="reader-icon-btn"
                onClick={() => openNotes('bookmarks')}
                aria-label="Marcadores e notas"
                data-testid="pdf-notes-button"
              >
                <Bookmark size={20} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="reader-icon-btn"
                onClick={() => setSheet('settings')}
                aria-label="Aparência e ajustes"
                title="Aparência e ajustes"
                data-testid="pdf-settings-button"
              >
                <SlidersHorizontal size={20} aria-hidden="true" />
              </button>
            </>
          }
        />
      ) : null}
      <div className="reader-progress-top" aria-hidden="true">
        <span style={{ width: `${Math.round(percent * 100)}%` }} />
      </div>

      <main
        className={`reader-main ${prefs.layout === 'vertical' ? 'is-vertical' : ''}`}
        ref={mainRef}
        style={{ ['--pdf-bg' as string]: prefs.colorFilter === 'night' ? '#0f1214' : '#e9e4d9' }}
      >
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
            <div
              className={`pdf-scroll ${prefs.textMode ? 'is-text-mode' : ''}`}
              ref={scrollRef}
              onScroll={handleHorizontalScroll}
              data-testid="pdf-scroll"
            >
              {prefs.textMode ? (
                <div className="pdf-text-stage" style={{ padding: `${margin}px` }}>
                  <div className="pdf-text-warning" role="note">
                    <AlertCircle size={16} aria-hidden="true" />
                    Modo texto experimental: o conteúdo é extraído da camada de texto do PDF e reorganizado pelo
                    aplicativo. A diagramação original não é preservada.
                  </div>
                  <div className="pdf-text-page">
                    <PdfTextContent doc={doc} pageNumber={pageNumber} zoom={prefs.zoom} />
                  </div>
                </div>
              ) : prefs.layout === 'vertical' ? (
                <div
                  className="pdf-vertical-stage"
                  style={{
                    padding: `${margin}px`,
                    gap: `${prefs.pageGap}px`,
                    ['--pdf-slot-width' as string]: `${Math.round(verticalSlotWidth)}px`,
                  }}
                >
                  {Array.from({ length: numPages }, (_, index) => {
                    const number = index + 1;
                    return (
                      <PdfCanvasPage
                        key={`pdf-v-${number}-${prefs.rotation}`}
                        doc={doc}
                        pageNumber={number}
                        boxWidth={verticalSlotWidth}
                        boxHeight={contentHeight}
                        prefs={prefs}
                        lazy
                        scrollRootRef={scrollRef}
                        aspectRatio={rotatedAspect}
                        slotRef={(element) => {
                          slotRefs.current[index] = element;
                        }}
                        onError={setRenderError}
                      />
                    );
                  })}
                </div>
              ) : (
                <div
                  className={`pdf-stage ${secondaryPage ? 'is-spread' : ''}`}
                  style={{ padding: `${margin}px`, gap: `${spreadGap}px` }}
                >
                  <PdfCanvasPage
                    key={`pdf-p-${pageNumber}-${renderRetry}-${prefs.rotation}`}
                    doc={doc}
                    pageNumber={pageNumber}
                    boxWidth={pageBoxWidth}
                    boxHeight={contentHeight}
                    prefs={prefs}
                    testId="pdf-canvas"
                    onError={setRenderError}
                  />
                  {secondaryPage ? (
                    <PdfCanvasPage
                      key={`pdf-s-${secondaryPage}-${renderRetry}-${prefs.rotation}`}
                      doc={doc}
                      pageNumber={secondaryPage}
                      boxWidth={pageBoxWidth}
                      boxHeight={contentHeight}
                      prefs={prefs}
                      testId="pdf-canvas-secondary"
                      onError={setRenderError}
                    />
                  ) : null}
                </div>
              )}
            </div>

            {selectedText ? (
              <div
                className="selection-toolbar"
                role="toolbar"
                aria-label="Destacar trecho selecionado"
                data-no-gesture
                onMouseDown={(event) => event.preventDefault()}
              >
                <span className="selection-preview">“{selectedText.slice(0, 70)}{selectedText.length > 70 ? '…' : ''}”</span>
                <div className="selection-colors" role="group" aria-label="Cor do destaque">
                  {(Object.keys(HIGHLIGHT_COLORS) as HighlightColor[]).map((color) => (
                    <button
                      key={color}
                      type="button"
                      className={`color-dot ${highlightColor === color ? 'is-active' : ''}`}
                      style={{ background: HIGHLIGHT_COLORS[color].hex }}
                      onClick={() => setHighlightColor(color)}
                      aria-label={`Cor ${HIGHLIGHT_COLORS[color].label}`}
                      aria-pressed={highlightColor === color}
                    />
                  ))}
                </div>
                <button type="button" className="btn btn-primary btn-small" onClick={saveSelectedHighlight}>
                  <Highlighter size={15} aria-hidden="true" />
                  Destacar seleção
                </button>
              </div>
            ) : null}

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

      {!controlsVisible ? (
        <button type="button" className="reader-show-controls" onClick={showControls} aria-label="Mostrar controles">
          <Eye size={18} aria-hidden="true" />
        </button>
      ) : null}

      {doc && controlsVisible ? (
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
              onClick={() => goToPage(pageNumber - step)}
              disabled={pageNumber <= 1}
              aria-label="Página anterior"
            >
              <ChevronLeft size={24} aria-hidden="true" />
            </button>
            <div className="page-slider-wrap">
              <div className="page-slider-label">
                <span data-testid="pdf-page-label">
                  Página {pageNumber} de {numPages}
                  {secondaryPage ? `–${secondaryPage}` : ''}
                </span>
                <span>
                  {formatPercent(percent)} · {fitLabel}
                  {remainingMs !== null ? ` · ~${formatDuration(remainingMs)} restantes` : ''}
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
              onClick={() => goToPage(pageNumber + step)}
              disabled={pageNumber >= numPages}
              aria-label="Próxima página"
              data-testid="pdf-next"
            >
              <ChevronRight size={24} aria-hidden="true" />
            </button>
          </div>
        </footer>
      ) : null}

      <ReaderSettingsSheet
        open={sheet === 'settings'}
        onClose={() => setSheet(null)}
        format="pdf"
        epub={DEFAULT_EPUB}
        pdf={prefs}
        comic={DEFAULT_COMIC}
        gestures={gestures}
        viewportWidth={viewport.width || window.innerWidth}
        fullscreen={fullscreen}
        onChangeEpub={() => undefined}
        onChangePdf={(patch) => updatePrefs(patch)}
        onChangeComic={() => undefined}
        onChangeGestures={handleChangeGestures}
        onResetDefaults={() => updatePrefs(resolvePdfPreferences(undefined))}
        onSaveGlobal={() => void onUpdateGlobalSettings({ pdf: prefsRef.current })}
        onToggleFullscreen={() => void toggleFullscreen()}
        onHideControls={() => {
          setSheet(null);
          setControlsVisible(false);
        }}
      />

      <ReaderNotesSheet
        open={sheet === 'notes'}
        initialTab={notesTab}
        onClose={() => setSheet(null)}
        format="pdf"
        currentLabel={currentLabel}
        currentPercent={percent}
        canHighlight={Boolean(prefs.textMode) || highlights.length > 0 || annotations.length > 0}
        bookmarks={bookmarks}
        highlights={highlights}
        annotations={annotations}
        session={session}
        remainingMs={remainingMs}
        onAddBookmark={handleAddBookmark}
        onDeleteBookmark={handleDeleteBookmark}
        onGoToBookmark={handleGoToBookmark}
        onGoToHighlight={handleGoToHighlight}
        onDeleteHighlight={handleDeleteHighlight}
        onAddAnnotation={handleAddAnnotation}
        onUpdateAnnotation={handleUpdateAnnotation}
        onDeleteAnnotation={handleDeleteAnnotation}
      />
    </div>
  );
}
