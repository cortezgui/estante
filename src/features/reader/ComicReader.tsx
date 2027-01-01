import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Eye,
  GalleryHorizontal,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Rows3,
  SlidersHorizontal,
} from 'lucide-react';
import { Spinner } from '../../components/Spinner';
import {
  deleteBookmark,
  listAnnotations,
  listBookmarks,
  listHighlights,
  saveBookmark,
} from '../../db/database';
import {
  resolveComicPreferences,
  resolveEpubPreferences,
  resolvePdfPreferences,
} from '../../lib/preferences';
import { clamp, createId, formatDuration, formatPercent } from '../../lib/utils';
import type {
  AnnotationRecord,
  BookRecord,
  BookProgress,
  BookmarkRecord,
  GestureSettings,
  GlobalReaderSettings,
  HighlightRecord,
} from '../../types';
import {
  openCbrArchive,
  openCbzArchive,
  type ComicArchive,
} from '../comic/archive';
import { describeError } from '../import/errors';
import { ReaderNotesSheet, type ReaderHistoryEntry } from './ReaderNotesSheet';
import { ReaderSettingsSheet } from './ReaderSettingsSheet';
import { ReaderTopBar } from './ReaderTopBar';
import { estimateRemainingMs } from './readingStats';
import { useProgressSaver } from './useProgressSaver';
import { useMotionPreference } from './useMotionPreference';
import { useReaderGestures } from './useReaderGestures';
import { useReadingSession } from './useReadingSession';

interface ComicReaderProps {
  book: BookRecord;
  blob: Blob;
  onExit: () => void;
  globalSettings: GlobalReaderSettings;
  onUpdateGlobalSettings: (patch: Partial<GlobalReaderSettings>) => Promise<void> | void;
}

type ComicSettings = ReturnType<typeof resolveComicPreferences>;
type ComicVariant =
  | 'horizontal-contain'
  | 'horizontal-width'
  | 'horizontal-height'
  | 'horizontal-original'
  | 'vertical';
type NotesTab = 'bookmarks' | 'highlights' | 'notes' | 'history' | 'stats';

const ZOOM_MIN = 1;
const ZOOM_MAX = 3;
const ZOOM_STEP = 0.25;
const SPREAD_MIN_WIDTH = 760;
const DEFAULT_EPUB = resolveEpubPreferences(undefined);
const DEFAULT_PDF = resolvePdfPreferences(undefined);

interface ComicPageProps {
  archive: ComicArchive;
  index: number;
  total: number;
  variant: ComicVariant;
  zoom: number;
  frameWidth?: number;
  frameHeight?: number;
  lazy?: boolean;
  scrollRootRef?: React.RefObject<HTMLDivElement | null>;
  slotRef?: (element: HTMLDivElement | null) => void;
}

function ComicPage({
  archive,
  index,
  total,
  variant,
  zoom,
  frameWidth,
  frameHeight,
  lazy = false,
  scrollRootRef,
  slotRef,
}: ComicPageProps) {
  const holderRef = useRef<HTMLDivElement | null>(null);
  const [near, setNear] = useState(!lazy);
  const [url, setUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [natural, setNatural] = useState({ width: 0, height: 0 });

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
      { root, rootMargin: '180% 0px 180% 0px', threshold: 0.01 },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [lazy, scrollRootRef]);

  useEffect(() => {
    if (!near) {
      setUrl(null);
      setStatus('loading');
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    setStatus('loading');
    archive
      .getPageBlob(index)
      .then((pageBlob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(pageBlob);
        setUrl(objectUrl);
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) {
          setUrl(null);
          setStatus('error');
        }
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [archive, index, near]);

  const alt = `Página ${index + 1} de ${total}`;

  if (variant === 'vertical') {
    return (
      <div
        ref={(element) => {
          holderRef.current = element;
          slotRef?.(element);
        }}
        className="comic-vertical-slot"
        data-page-index={index}
      >
        {status === 'ready' && url ? (
          <img
            src={url}
            alt={alt}
            className="comic-vertical-img"
            draggable={false}
            loading="lazy"
            decoding="async"
          />
        ) : status === 'error' ? (
          <div className="comic-page-error" role="img" aria-label={alt}>
            <AlertCircle size={26} aria-hidden="true" />
            <span>Não foi possível exibir esta página.</span>
          </div>
        ) : (
          <div className="comic-page-placeholder" role="img" aria-label={`${alt} — carregando`}>
            <Spinner size={22} />
          </div>
        )}
      </div>
    );
  }

  const style: React.CSSProperties = {};
  if (frameWidth && frameHeight) {
    style.width = `${Math.round(frameWidth)}px`;
    style.height = `${Math.round(frameHeight)}px`;
  } else if (frameWidth) {
    style.width = `${Math.round(frameWidth)}px`;
  } else if (frameHeight) {
    style.height = `${Math.round(frameHeight)}px`;
  }

  const imgStyle: React.CSSProperties = {};
  if (variant === 'horizontal-original' && natural.width > 0) {
    imgStyle.width = `${Math.round(natural.width * zoom)}px`;
    imgStyle.height = 'auto';
    imgStyle.maxWidth = 'none';
  }

  return (
    <div
      ref={holderRef}
      className={`comic-h-page is-${variant.replace('horizontal-', '')}`}
      style={style}
      data-testid="comic-page"
    >
      {status === 'ready' && url ? (
        <img
          src={url}
          alt={alt}
          draggable={false}
          decoding="async"
          style={imgStyle}
          onLoad={(event) => {
            const image = event.currentTarget;
            if (image.naturalWidth && image.naturalHeight) {
              setNatural({ width: image.naturalWidth, height: image.naturalHeight });
            }
          }}
          data-testid="comic-image"
        />
      ) : status === 'error' ? (
        <div className="comic-page-error comic-page-error-h" role="img" aria-label={alt}>
          <AlertCircle size={28} aria-hidden="true" />
          <span>Não foi possível exibir esta página.</span>
        </div>
      ) : (
        <div className="comic-page-loader" role="img" aria-label={`${alt} — carregando`}>
          <Spinner size={26} label="Carregando página…" />
        </div>
      )}
    </div>
  );
}

export function ComicReader({
  book,
  blob,
  onExit,
  globalSettings,
  onUpdateGlobalSettings,
}: ComicReaderProps) {
  const initialPrefs = useMemo(
    () => resolveComicPreferences(book.preferences.comic ?? globalSettings.comic),
    // As preferências iniciais são lidas uma única vez ao abrir o livro.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [book.id],
  );
  const initialIndex = useMemo(() => {
    const saved = book.progress.currentPage;
    return typeof saved === 'number' && Number.isFinite(saved) && saved >= 1 ? Math.floor(saved) - 1 : 0;
  }, [book.progress.currentPage]);

  const [archive, setArchive] = useState<ComicArchive | null>(null);
  const [totalPages, setTotalPages] = useState(0);
  const [currentIndex, setCurrentIndex] = useState(initialIndex);
  const [prefs, setPrefs] = useState<ComicSettings>(initialPrefs);
  useMotionPreference(prefs.animations);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const [gestures, setGestures] = useState<GestureSettings>(globalSettings.gestures);
  const gesturesRef = useRef(gestures);
  gesturesRef.current = gestures;
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingDetail, setLoadingDetail] = useState('Abrindo arquivo…');
  const [loadingProgress, setLoadingProgress] = useState<number | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [resumeNotice, setResumeNotice] = useState<number | null>(initialIndex > 0 ? initialIndex + 1 : null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [sheet, setSheet] = useState<'settings' | 'notes' | null>(null);
  const [notesTab, setNotesTab] = useState<NotesTab>('bookmarks');
  const [controlsVisible, setControlsVisible] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [highlights, setHighlights] = useState<HighlightRecord[]>([]);
  const [annotations, setAnnotations] = useState<AnnotationRecord[]>([]);
  const [history, setHistory] = useState<Array<{ index: number; label: string; detail: string }>>([]);
  const [actionError, setActionError] = useState<string | null>(null);

  const archiveRef = useRef<ComicArchive | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const slotRefs = useRef<Array<HTMLDivElement | null>>([]);
  const scrollRafRef = useRef<number | null>(null);
  /** Página que deve permanecer alinhada enquanto o modo vertical assenta (imagens carregando). */
  const anchorRef = useRef<number | null>(null);
  const { schedule: scheduleSave } = useProgressSaver(book.id);
  const session = useReadingSession(book.id);

  // Abre o arquivo CBZ/CBR.
  useEffect(() => {
    let cancelled = false;
    const previous = archiveRef.current;
    archiveRef.current = null;
    previous?.dispose();
    setArchive(null);
    setTotalPages(0);
    setLoadError(null);
    setLoadingProgress(null);
    setLoadingDetail(book.format === 'cbr' ? 'Descompactando CBR…' : 'Abrindo CBZ…');

    void (async () => {
      let created: ComicArchive | null = null;
      try {
        const buffer = await blob.arrayBuffer();
        if (cancelled) return;
        if (book.format === 'cbr') {
          created = await openCbrArchive(buffer, (done, total) => {
            if (!cancelled) {
              setLoadingProgress(total > 0 ? done / total : null);
              setLoadingDetail(`Descompactando imagens (${done}/${total})…`);
            }
          });
        } else {
          created = await openCbzArchive(buffer);
        }
        if (cancelled) {
          created.dispose();
          return;
        }
        archiveRef.current = created;
        slotRefs.current = [];
        setCurrentIndex((index) => clamp(index, 0, Math.max(0, created!.pageCount - 1)));
        setTotalPages(created.pageCount);
        setArchive(created);
      } catch (error) {
        if (!cancelled) {
          setLoadError(
            describeError(error, 'Não foi possível abrir este arquivo de quadrinhos. Ele pode estar corrompido.'),
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [blob, book.format, loadAttempt]);

  useEffect(() => {
    return () => {
      archiveRef.current?.dispose();
      archiveRef.current = null;
    };
  }, []);

  // Dados de leitura do livro (marcadores, destaques e notas).
  useEffect(() => {
    let cancelled = false;
    void Promise.all([listBookmarks(book.id), listHighlights(book.id), listAnnotations(book.id)])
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

  // Mede a área disponível para o modo página a página.
  useEffect(() => {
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
  }, []);

  const scrollToPage = useCallback((index: number) => {
    const root = scrollRef.current;
    const element = slotRefs.current[index];
    if (!root || !element) return;
    const top = element.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - 8;
    root.scrollTo({ top: Math.max(0, top), behavior: 'auto' });
  }, []);

  // Ao voltar para o modo página a página, zera a rolagem.
  useEffect(() => {
    if (!archive || prefs.mode === 'vertical') return;
    scrollRef.current?.scrollTo({ top: 0, left: 0 });
  }, [archive, prefs.mode]);

  // Ao entrar no modo vertical, mantém a página atual alinhada enquanto as imagens
  // preguiçosas carregam: cada imagem que chega muda a altura dos espaços e, sem
  // isso, a rolagem (e a página detectada) saltaria para outra página.
  useEffect(() => {
    if (prefs.mode !== 'vertical' || !archive) {
      anchorRef.current = null;
      return;
    }
    const root = scrollRef.current;
    const strip = root?.firstElementChild instanceof HTMLElement ? root.firstElementChild : null;
    if (!root || !strip) return;

    const target = currentIndex;
    anchorRef.current = target;
    const startedAt = Date.now();
    let quietTimer: number | null = null;
    let pollTimer: number | null = null;
    let done = false;

    const finish = () => {
      if (done) return;
      done = true;
      anchorRef.current = null;
      if (quietTimer !== null) window.clearTimeout(quietTimer);
      if (pollTimer !== null) window.clearInterval(pollTimer);
    };
    const align = () => {
      if (!done) scrollToPage(target);
    };
    const targetLoaded = () => {
      const img = slotRefs.current[target]?.querySelector('img');
      return img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0;
    };
    const scheduleQuietFinish = () => {
      if (done) return;
      if (quietTimer !== null) window.clearTimeout(quietTimer);
      quietTimer = window.setTimeout(finish, 240);
    };
    const release = () => finish();

    align();
    const observer = new ResizeObserver(() => {
      align();
      if (targetLoaded() || Date.now() - startedAt > 5000) scheduleQuietFinish();
    });
    observer.observe(strip);
    pollTimer = window.setInterval(() => {
      if (done) return;
      align();
      if (targetLoaded() && quietTimer === null) scheduleQuietFinish();
      if (Date.now() - startedAt > 5000 && quietTimer === null) scheduleQuietFinish();
    }, 100);

    // Qualquer gesto do usuário encerra a fixação e devolve o controle da rolagem.
    root.addEventListener('touchstart', release, { passive: true });
    root.addEventListener('wheel', release, { passive: true });
    root.addEventListener('pointerdown', release);
    window.addEventListener('keydown', release);

    return () => {
      finish();
      observer.disconnect();
      root.removeEventListener('touchstart', release);
      root.removeEventListener('wheel', release);
      root.removeEventListener('pointerdown', release);
      window.removeEventListener('keydown', release);
    };
    // currentIndex é lido apenas no instante da troca para o modo vertical.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [archive, prefs.mode, scrollToPage]);

  // Salva página atual e progresso.
  useEffect(() => {
    if (!archive || totalPages < 1) return;
    const progress: BookProgress = {
      percentage: clamp((currentIndex + 1) / totalPages, 0, 1),
      currentPage: currentIndex + 1,
      totalPages,
      updatedAt: Date.now(),
    };
    scheduleSave({ progress }, 250);
    setHistory((previous) => {
      if (previous[0]?.index === currentIndex) return previous;
      const next = {
        index: currentIndex,
        label: `Página ${currentIndex + 1}`,
        detail: formatPercent(clamp((currentIndex + 1) / totalPages, 0, 1)),
      };
      return [next, ...previous.filter((entry) => entry.index !== currentIndex)].slice(0, 20);
    });
  }, [archive, currentIndex, totalPages, scheduleSave]);

  useEffect(() => {
    if (resumeNotice === null) return;
    const timer = window.setTimeout(() => setResumeNotice(null), 3600);
    return () => window.clearTimeout(timer);
  }, [resumeNotice]);

  useEffect(() => {
    if (actionError === null) return;
    const timer = window.setTimeout(() => setActionError(null), 4500);
    return () => window.clearTimeout(timer);
  }, [actionError]);

  const updatePrefs = useCallback(
    (patch: Partial<ComicSettings>, delay = 150) => {
      const next = resolveComicPreferences({ ...prefsRef.current, ...patch });
      prefsRef.current = next;
      setPrefs(next);
      scheduleSave({ preferences: { ...book.preferences, comic: next } }, delay);
    },
    [book.preferences, scheduleSave],
  );

  const changeZoom = useCallback(
    (nextZoom: number) => {
      updatePrefs({ zoom: clamp(Math.round(nextZoom * 100) / 100, ZOOM_MIN, ZOOM_MAX) });
    },
    [updatePrefs],
  );

  const twoPageActive = useMemo(() => {
    if (prefs.mode !== 'horizontal' || prefs.spread !== 'double') return false;
    if (viewport.width < SPREAD_MIN_WIDTH || totalPages < 2) return false;
    return true;
  }, [prefs.mode, prefs.spread, totalPages, viewport.width]);

  const goToPage = useCallback(
    (next: number) => {
      if (!archive) return;
      const clamped = clamp(Math.round(next), 0, archive.pageCount - 1);
      setCurrentIndex(clamped);
      if (prefsRef.current.mode === 'vertical') {
        window.requestAnimationFrame(() => scrollToPage(clamped));
      } else {
        scrollRef.current?.scrollTo({ top: 0, left: 0 });
      }
    },
    [archive, scrollToPage],
  );

  const stepSize = twoPageActive ? 2 : 1;

  // Detecta a página visível durante a rolagem vertical.
  const handleVerticalScroll = useCallback(() => {
    if (prefsRef.current.mode !== 'vertical') return;
    // Enquanto a troca para o modo vertical está assentando, a rolagem é
    // reposicionada pela própria troca de layout e não deve mudar a página.
    if (anchorRef.current !== null) return;
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const root = scrollRef.current;
      if (!root || prefsRef.current.mode !== 'vertical') return;
      const rootRect = root.getBoundingClientRect();
      const focusY = rootRect.top + rootRect.height * 0.42;
      let bestIndex = -1;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let index = 0; index < slotRefs.current.length; index += 1) {
        const element = slotRefs.current[index];
        if (!element) continue;
        const rect = element.getBoundingClientRect();
        if (rect.top <= focusY && rect.bottom >= focusY) {
          bestIndex = index;
          bestDistance = 0;
          break;
        }
        const distance = Math.min(Math.abs(rect.top - focusY), Math.abs(rect.bottom - focusY));
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = index;
        }
      }
      if (bestIndex >= 0) {
        setCurrentIndex((previous) => (previous === bestIndex ? previous : bestIndex));
      }
    });
  }, []);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) window.cancelAnimationFrame(scrollRafRef.current);
    };
  }, []);

  // Atalhos de teclado no modo página a página.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (sheet !== null) return;
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown') {
        event.preventDefault();
        if (prefsRef.current.mode === 'vertical') goToPage(currentIndex + 1);
        else goToPage(currentIndex + (twoPageActive ? 2 : 1));
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        if (prefsRef.current.mode === 'vertical') goToPage(currentIndex - 1);
        else goToPage(currentIndex - (twoPageActive ? 2 : 1));
      } else if (event.key === 'Home') {
        event.preventDefault();
        goToPage(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        goToPage(totalPages > 0 ? totalPages - 1 : 0);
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
  }, [changeZoom, currentIndex, goToPage, sheet, totalPages, twoPageActive]);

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
      if (!archive) return;
      const step = prefsRef.current.mode === 'vertical' ? 1 : twoPageActive ? 2 : 1;
      goToPage(currentIndex + (direction === 'next' ? step : -step));
    },
    [archive, currentIndex, goToPage, twoPageActive],
  );

  useReaderGestures(scrollRef, Boolean(archive && totalPages > 0), {
    gestures,
    zoom: prefs.zoom,
    minZoom: ZOOM_MIN,
    maxZoom: ZOOM_MAX,
    zoomEnabled: true,
    swipeEnabled: prefs.mode !== 'vertical',
    tapNavigationEnabled: true,
    onZoom: changeZoom,
    onNavigate: handleSwipeNavigate,
    onTapCenter: () => setControlsVisible((value) => !value),
  });

  const handleChangeGestures = useCallback(
    (patch: Partial<GestureSettings>) => {
      const next = { ...gesturesRef.current, ...patch };
      gesturesRef.current = next;
      setGestures(next);
      void onUpdateGlobalSettings({ gestures: next });
    },
    [onUpdateGlobalSettings],
  );

  const zoomOut = () => changeZoom(prefs.zoom - ZOOM_STEP);
  const zoomIn = () => changeZoom(prefs.zoom + ZOOM_STEP);
  const resetZoom = () => changeZoom(1);

  // --------------------------------------------------------------- Anotações
  const refreshBookmarks = useCallback(async () => {
    try {
      setBookmarks(await listBookmarks(book.id));
    } catch {
      setActionError('Não foi possível carregar os marcadores.');
    }
  }, [book.id]);

  const percent = totalPages > 0 ? (currentIndex + 1) / totalPages : 0;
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
        page: currentIndex + 1,
        percentage: totalPages > 0 ? clamp((currentIndex + 1) / totalPages, 0, 1) : 0,
      };
      setBookmarks((current) => [bookmark, ...current]);
      void saveBookmark(bookmark).then(refreshBookmarks).catch(() => setActionError('Não foi possível salvar o marcador.'));
    },
    [book.id, currentIndex, refreshBookmarks, totalPages],
  );

  const handleDeleteBookmark = useCallback(
    (id: string) => {
      setBookmarks((current) => current.filter((item) => item.id !== id));
      void deleteBookmark(id).catch(() => setActionError('Não foi possível excluir o marcador.'));
    },
    [],
  );

  const handleGoToBookmark = useCallback(
    (bookmark: BookmarkRecord) => {
      if (typeof bookmark.page === 'number') goToPage(bookmark.page - 1);
    },
    [goToPage],
  );

  const handleGoToHighlight = useCallback(
    (highlight: HighlightRecord) => {
      if (typeof highlight.page === 'number') goToPage(highlight.page - 1);
    },
    [goToPage],
  );

  const handleGoToHistory = useCallback(
    (id: string) => {
      const index = Number(id);
      if (Number.isInteger(index)) goToPage(index);
    },
    [goToPage],
  );

  // Quadrinhos são imagens: destaques e anotações de texto não se aplicam.
  const noop = useCallback(() => undefined, []);

  const archiveReady = Boolean(archive && totalPages > 0);
  const isVertical = prefs.mode === 'vertical';
  const margin = prefs.margin;
  const gap = prefs.pageGap;
  const availableWidth = Math.max(100, viewport.width - margin * 2 - (twoPageActive ? gap : 0));
  const availableHeight = Math.max(100, viewport.height - margin * 2);
  const slotWidth = twoPageActive ? (availableWidth - gap) / 2 : availableWidth;
  let frameWidth: number | undefined;
  let frameHeight: number | undefined;
  if (prefs.fit === 'contain') {
    frameWidth = slotWidth * prefs.zoom;
    frameHeight = availableHeight * prefs.zoom;
  } else if (prefs.fit === 'width') {
    frameWidth = slotWidth * prefs.zoom;
  } else if (prefs.fit === 'height') {
    frameHeight = availableHeight * prefs.zoom;
  }
  const horizontalVariant: ComicVariant =
    prefs.fit === 'contain'
      ? 'horizontal-contain'
      : prefs.fit === 'width'
        ? 'horizontal-width'
        : prefs.fit === 'height'
          ? 'horizontal-height'
          : 'horizontal-original';
  const secondaryIndex = twoPageActive && currentIndex + 1 < totalPages ? currentIndex + 1 : null;
  const formatLabel = book.format.toUpperCase();
  const pageLabel = secondaryIndex !== null
    ? `Página ${currentIndex + 1}–${secondaryIndex + 1} de ${totalPages}`
    : `Página ${currentIndex + 1} de ${totalPages}`;

  const historyEntries: ReaderHistoryEntry[] = useMemo(
    () => history.map((entry) => ({ id: String(entry.index), label: entry.label, detail: entry.detail })),
    [history],
  );

  return (
    <div
      className={`reader-shell comic-reader ${controlsVisible ? '' : 'controls-hidden'}`}
      data-testid="comic-reader"
    >
      {controlsVisible ? (
        <ReaderTopBar
          title={book.title}
          subtitle={`${formatLabel} · Quadrinhos${totalPages > 0 ? ` · ${totalPages} páginas` : ''}`}
          onBack={onExit}
          actions={
            <>
              <button
                type="button"
                className="reader-icon-btn"
                onClick={() => {
                  setNotesTab('bookmarks');
                  setSheet('notes');
                }}
                disabled={!archiveReady}
                aria-label="Marcadores e notas"
                title="Marcadores e notas"
                data-testid="comic-notes-button"
              >
                <Bookmark size={20} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="reader-icon-btn"
                onClick={() => setSheet('settings')}
                disabled={!archiveReady}
                aria-label="Aparência e ajustes"
                title="Aparência e ajustes"
                data-testid="comic-settings-button"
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

      <main className="reader-main comic-main" ref={mainRef}>
        {loadError ? (
          <div className="reader-error" role="alert">
            <span className="reader-error-icon" aria-hidden="true">
              <AlertCircle size={28} />
            </span>
            <h2>Não foi possível abrir este arquivo</h2>
            <p>{loadError}</p>
            <div className="reader-error-actions">
              <button type="button" className="btn btn-primary" onClick={onExit}>
                Voltar à biblioteca
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setLoadAttempt((value) => value + 1)}>
                <RotateCcw size={17} aria-hidden="true" />
                Tentar novamente
              </button>
            </div>
          </div>
        ) : !archiveReady || !archive ? (
          <div className="reader-status">
            <Spinner size={30} label={loadingDetail} />
            {loadingProgress !== null ? (
              <div className="reader-load-progress">
                <div className="progress-track progress-track-lg">
                  <span style={{ width: `${Math.round(loadingProgress * 100)}%` }} />
                </div>
                <span>{Math.round(loadingProgress * 100)}%</span>
              </div>
            ) : null}
            {book.format === 'cbr' ? (
              <p className="reader-status-note">
                Arquivos CBR são descompactados neste dispositivo. Quanto maior o arquivo, mais tempo pode levar.
              </p>
            ) : null}
          </div>
        ) : (
          <div
            className={`comic-scroll ${isVertical ? 'comic-vertical-scroll' : 'comic-horizontal-scroll'}`}
            ref={scrollRef}
            onScroll={handleVerticalScroll}
            data-testid={isVertical ? 'comic-vertical-scroll' : 'comic-horizontal-scroll'}
            style={{ ['--comic-gap' as string]: `${gap}px` }}
          >
            {isVertical ? (
              <div
                className="comic-vertical-strip"
                style={
                  {
                    '--comic-zoom': String(prefs.zoom),
                    gap: `${gap}px`,
                    padding: `${margin}px ${margin}px 28px`,
                  } as React.CSSProperties
                }
              >
                {archive.pageNames.map((_, index) => (
                  <ComicPage
                    key={`v-${index}`}
                    archive={archive}
                    index={index}
                    total={totalPages}
                    variant="vertical"
                    zoom={prefs.zoom}
                    lazy
                    scrollRootRef={scrollRef}
                    slotRef={(element) => {
                      slotRefs.current[index] = element;
                    }}
                  />
                ))}
              </div>
            ) : (
              <div
                className={`comic-horizontal-stage ${twoPageActive ? 'is-spread' : ''}`}
                style={{ padding: `${margin}px 12px`, gap: `${gap}px` }}
              >
                {viewport.width > 0 ? (
                  <>
                    <ComicPage
                      key={`h-${currentIndex}-${prefs.fit}-${prefs.zoom}`}
                      archive={archive}
                      index={currentIndex}
                      total={totalPages}
                      variant={horizontalVariant}
                      zoom={prefs.zoom}
                      frameWidth={frameWidth}
                      frameHeight={frameHeight}
                    />
                    {secondaryIndex !== null ? (
                      <ComicPage
                        key={`h2-${secondaryIndex}-${prefs.fit}-${prefs.zoom}`}
                        archive={archive}
                        index={secondaryIndex}
                        total={totalPages}
                        variant={horizontalVariant}
                        zoom={prefs.zoom}
                        frameWidth={frameWidth}
                        frameHeight={frameHeight}
                      />
                    ) : null}
                  </>
                ) : null}
              </div>
            )}
          </div>
        )}

        {archiveReady && resumeNotice !== null ? (
          <div className="reader-notice" role="status">
            <RotateCcw size={15} aria-hidden="true" />
            Retomado da página {resumeNotice}
          </div>
        ) : null}

        {actionError ? (
          <div className="reader-notice is-error" role="alert">
            <AlertCircle size={15} aria-hidden="true" />
            {actionError}
          </div>
        ) : null}
      </main>

      {archiveReady && !controlsVisible ? (
        <button type="button" className="reader-show-controls" onClick={showControls} aria-label="Mostrar controles">
          <Eye size={18} aria-hidden="true" />
        </button>
      ) : null}

      {archiveReady && controlsVisible ? (
        <footer className="reader-bottombar">
          <div className="reader-control-row">
            <div className="segmented-control compact" role="group" aria-label="Modo de leitura">
              <button
                type="button"
                className={!isVertical ? 'is-active' : ''}
                onClick={() => updatePrefs({ mode: 'horizontal' })}
                aria-pressed={!isVertical}
                title="Página a página"
              >
                <GalleryHorizontal size={15} aria-hidden="true" />
                Página
              </button>
              <button
                type="button"
                className={isVertical ? 'is-active' : ''}
                onClick={() => updatePrefs({ mode: 'vertical' })}
                aria-pressed={isVertical}
                title="Rolagem vertical"
                data-testid="comic-mode-vertical"
              >
                <Rows3 size={15} aria-hidden="true" />
                Vertical
              </button>
            </div>

            <div className="zoom-control" role="group" aria-label="Zoom">
              <button
                type="button"
                onClick={zoomOut}
                disabled={prefs.zoom <= ZOOM_MIN}
                aria-label="Diminuir zoom"
              >
                <Minus size={18} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="zoom-value"
                onClick={resetZoom}
                aria-label={`Zoom de ${Math.round(prefs.zoom * 100)} por cento. Toque para restaurar 100%`}
              >
                {Math.round(prefs.zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={zoomIn}
                disabled={prefs.zoom >= ZOOM_MAX}
                aria-label="Aumentar zoom"
              >
                <Plus size={18} aria-hidden="true" />
              </button>
            </div>

            {!isVertical ? (
              <div className="segmented-control compact fit-control" role="group" aria-label="Ajuste da página">
                <button
                  type="button"
                  className={prefs.fit === 'contain' ? 'is-active' : ''}
                  onClick={() => updatePrefs({ fit: 'contain' })}
                  aria-pressed={prefs.fit === 'contain'}
                  title="Ajustar à tela"
                >
                  <Maximize2 size={15} aria-hidden="true" />
                  Tela
                </button>
                <button
                  type="button"
                  className={prefs.fit === 'width' ? 'is-active' : ''}
                  onClick={() => updatePrefs({ fit: 'width' })}
                  aria-pressed={prefs.fit === 'width'}
                  title="Ajustar à largura"
                >
                  <ArrowLeftRight size={15} aria-hidden="true" />
                  Largura
                </button>
              </div>
            ) : null}
          </div>

          <div className="page-nav-row">
            <button
              type="button"
              className="reader-icon-btn"
              onClick={() => goToPage(currentIndex - stepSize)}
              disabled={currentIndex <= 0}
              aria-label="Página anterior"
            >
              <ChevronLeft size={24} aria-hidden="true" />
            </button>
            <div className="page-slider-wrap">
              <div className="page-slider-label">
                <span data-testid="comic-page-label">{pageLabel}</span>
                <span>
                  {formatPercent(percent)}
                  {remainingMs !== null ? ` · ~${formatDuration(remainingMs)} restantes` : ''}
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={Math.max(1, totalPages)}
                step={1}
                value={currentIndex + 1}
                onChange={(event) => goToPage(Number(event.target.value) - 1)}
                aria-label="Ir para página"
                data-testid="comic-slider"
              />
            </div>
            <button
              type="button"
              className="reader-icon-btn"
              onClick={() => goToPage(currentIndex + stepSize)}
              disabled={currentIndex >= totalPages - 1}
              aria-label="Próxima página"
              data-testid="comic-next"
            >
              <ChevronRight size={24} aria-hidden="true" />
            </button>
          </div>
        </footer>
      ) : null}

      <ReaderSettingsSheet
        open={sheet === 'settings'}
        onClose={() => setSheet(null)}
        format={book.format}
        epub={DEFAULT_EPUB}
        pdf={DEFAULT_PDF}
        comic={prefs}
        gestures={gestures}
        viewportWidth={viewport.width || window.innerWidth}
        fullscreen={fullscreen}
        onChangeEpub={() => undefined}
        onChangePdf={() => undefined}
        onChangeComic={(patch) => updatePrefs(patch)}
        onChangeGestures={handleChangeGestures}
        onResetDefaults={() => updatePrefs(resolveComicPreferences(undefined))}
        onSaveGlobal={() => void onUpdateGlobalSettings({ comic: prefsRef.current })}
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
        format={book.format}
        currentLabel={`Página ${currentIndex + 1}`}
        currentPercent={percent}
        canHighlight={false}
        bookmarks={bookmarks}
        highlights={highlights}
        annotations={annotations}
        session={session}
        remainingMs={remainingMs}
        history={historyEntries}
        onGoToHistory={handleGoToHistory}
        onAddBookmark={handleAddBookmark}
        onDeleteBookmark={handleDeleteBookmark}
        onGoToBookmark={handleGoToBookmark}
        onGoToHighlight={handleGoToHighlight}
        onDeleteHighlight={noop}
        onAddAnnotation={noop}
        onUpdateAnnotation={noop}
        onDeleteAnnotation={noop}
      />
    </div>
  );
}
