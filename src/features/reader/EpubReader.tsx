import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ePub, {
  type Book as EpubBook,
  type Contents,
  type Location,
  type NavItem,
  type Rendition,
} from 'epubjs';
import {
  AlertCircle,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Eye,
  ListTree,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import { Sheet } from '../../components/Sheet';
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
  EPUB_THEMES,
  HIGHLIGHT_COLORS,
  type AnnotationRecord,
  type BookmarkRecord,
  type BookProgress,
  type BookRecord,
  type EpubFontFamily,
  type GestureSettings,
  type GlobalReaderSettings,
  type HighlightColor,
  type HighlightRecord,
} from '../../types';
import { describeError } from '../import/errors';
import { ReaderNotesSheet, type ReaderHistoryEntry } from './ReaderNotesSheet';
import { ReaderSettingsSheet } from './ReaderSettingsSheet';
import { ReaderTopBar } from './ReaderTopBar';
import { estimateRemainingMs } from './readingStats';
import { useMotionPreference } from './useMotionPreference';
import { useProgressSaver } from './useProgressSaver';
import { useReadingSession } from './useReadingSession';

interface EpubReaderProps {
  book: BookRecord;
  blob: Blob;
  onExit: () => void;
  globalSettings: GlobalReaderSettings;
  onUpdateGlobalSettings: (patch: Partial<GlobalReaderSettings>) => Promise<void> | void;
}

interface FlatTocItem {
  href: string;
  label: string;
  depth: number;
  key: string;
}

interface EpubPinchState {
  startDistance: number;
  startFont: number;
  lastRatio: number;
  anchorCfi: string | null;
  appliedFont: number;
  liveChanged: boolean;
  pendingFont: number | null;
  rafId: number | null;
}

type SheetKind = 'toc' | 'settings' | 'notes' | null;
type NotesTab = 'bookmarks' | 'highlights' | 'notes' | 'history' | 'stats';

const FONT_SIZES = { min: 80, max: 180, step: 5 };
const SPREAD_MIN_WIDTH = 760;
const ZOOM_FONT_STEP = 10;
const DEFAULT_PDF = resolvePdfPreferences(undefined);
const DEFAULT_COMIC = resolveComicPreferences(undefined);

/**
 * Corrida conhecida do epub.js: ao fechar o leitor, `Section.destroy()` zera `hooks`
 * enquanto uma seção ainda pode estar carregando (troca de capítulo, ajuste de
 * aparência ou pré-carregamento). Quando a carga pendente termina, o epub.js lança
 * um TypeError sem consumidor. Durante alguns segundos após fechar um EPUB, tratamos
 * apenas esse motivo específico para que não vire um erro não capturado; qualquer
 * outra rejeição continua sendo reportada normalmente.
 */
let epubTeardownGuardUntil = 0;
let epubTeardownGuardInstalled = false;
const EPUB_TEARDOWN_REASON = /this\.hooks|reading ['"](content|hooks)['"]/i;

function armEpubTeardownGuard() {
  epubTeardownGuardUntil = Date.now() + 5000;
  if (epubTeardownGuardInstalled || typeof window === 'undefined') return;
  epubTeardownGuardInstalled = true;
  window.addEventListener('unhandledrejection', (event) => {
    if (Date.now() > epubTeardownGuardUntil) return;
    const reason: unknown = event.reason;
    const message =
      reason && typeof reason === 'object' && 'message' in reason
        ? String((reason as { message?: unknown }).message ?? '')
        : '';
    if (EPUB_TEARDOWN_REASON.test(message)) event.preventDefault();
  });
}

function baseHref(value: string): string {
  let decoded = value.split('#')[0].split('?')[0];
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // Mantém o valor original quando a URL tem escape inválido.
  }
  return decoded.replace(/^\.\//, '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
}

function hrefMatches(tocHref: string, currentHref: string): boolean {
  const a = baseHref(tocHref);
  const b = baseHref(currentHref);
  if (!a || !b) return false;
  return a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
}

function flattenToc(items: NavItem[], depth = 0, prefix = ''): FlatTocItem[] {
  const result: FlatTocItem[] = [];
  items.forEach((item, index) => {
    const key = `${prefix}${index}`;
    const label = (item.label || '').replace(/\s+/g, ' ').trim() || 'Seção sem título';
    if (item.href) {
      result.push({ href: item.href, label, depth, key });
    }
    if (item.subitems && item.subitems.length > 0) {
      result.push(...flattenToc(item.subitems, depth + 1, `${key}-`));
    }
  });
  return result;
}

function buildEpubFontStack(fontFamily: EpubFontFamily): string | null {
  switch (fontFamily) {
    case 'original':
      return null;
    case 'serif':
      return "Georgia, 'Iowan Old Style', 'Palatino Linotype', 'Book Antiqua', 'Times New Roman', serif";
    case 'sans':
      return "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
    case 'mono':
      return "'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', monospace";
    case 'georgia':
      return 'Georgia, serif';
    case 'arial':
      return 'Arial, Helvetica, sans-serif';
    default:
      return null;
  }
}

function hexToRgba(hex: string, alpha: number): string {
  const value = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.slice(1) : '000000';
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

type ResolvedEpubTheme = { background: string; foreground: string; muted: string; link: string };

function resolveEpubTheme(prefs: ReturnType<typeof resolveEpubPreferences>): ResolvedEpubTheme {
  if (prefs.theme === 'personalizado') {
    return {
      background: prefs.customBackground,
      foreground: prefs.customForeground,
      muted: hexToRgba(prefs.customForeground, 0.66),
      link: prefs.customLink,
    };
  }
  const theme = EPUB_THEMES[prefs.theme] ?? EPUB_THEMES.papel;
  return { background: theme.background, foreground: theme.foreground, muted: theme.muted, link: theme.link };
}

/**
 * CSS injetado em cada documento do EPUB. Usa apenas recursos locais (fontes do
 * sistema) e `!important` para que a escolha de tema e tipografia do leitor
 * prevaleça sobre estilos problemáticos do livro. O arquivo original nunca é
 * alterado: tudo é aplicado como folha de estilo adicional em tempo de leitura.
 */
function buildEpubCss(prefs: ReturnType<typeof resolveEpubPreferences>): string {
  const theme = resolveEpubTheme(prefs);
  const fontStack = buildEpubFontStack(prefs.fontFamily);
  const typography = !prefs.preserveOriginal;
  const weight = prefs.fontWeight === 'bold' ? 700 : 400;
  const rules: string[] = [];

  rules.push(`
    html, body {
      background-color: ${theme.background} !important;
      color: ${theme.foreground} !important;
    }
    body {
      margin: 0 !important;
      padding: 18px ${prefs.margin}px 28px ${prefs.margin}px !important;
      box-sizing: border-box !important;
      max-width: 100% !important;
      min-width: 0 !important;
      overflow-wrap: break-word !important;
      word-wrap: break-word !important;
      -webkit-text-size-adjust: 100% !important;
      text-size-adjust: 100% !important;
    }
    body * {
      color: inherit !important;
    }
    body a, body a * {
      color: ${theme.link} !important;
      text-decoration-color: ${theme.link} !important;
    }
    body h1, body h2, body h3, body h4, body h5, body h6 {
      color: ${theme.foreground} !important;
      page-break-after: avoid;
      break-after: avoid;
    }
    body img, body svg, body image, body video, body canvas {
      max-width: 100% !important;
      height: auto !important;
      object-fit: contain;
    }
    body img {
      page-break-inside: avoid;
      break-inside: avoid;
    }
    body hr {
      border-color: ${theme.muted} !important;
    }
    body table {
      max-width: 100% !important;
    }
    body::selection, body *::selection {
      background: ${hexToRgba(theme.link, 0.22)};
    }
  `);

  if (prefs.columnWidth > 0) {
    rules.push(`
      body {
        max-width: ${prefs.columnWidth}px !important;
        margin-left: auto !important;
        margin-right: auto !important;
      }
    `);
  }

  if (prefs.reduceVisuals) {
    rules.push(`
      body {
        background-image: none !important;
      }
      body * {
        background-color: transparent !important;
        background-image: none !important;
        box-shadow: none !important;
        text-shadow: none !important;
      }
    `);
  }

  if (typography) {
    const familyRule = fontStack ? `font-family: ${fontStack} !important;` : '';
    const inheritFamilyRule = fontStack ? `body * { font-family: inherit !important; }` : '';
    const alignRule =
      prefs.textAlign !== 'original' ? `text-align: ${prefs.textAlign} !important;` : '';
    const alignChildrenRule =
      prefs.textAlign !== 'original'
        ? `body p, body li, body blockquote, body dd, body dt, body td, body th, body figcaption, body div { text-align: ${prefs.textAlign} !important; }`
        : '';
    rules.push(`
      ${inheritFamilyRule}
      body {
        ${familyRule}
        font-size: ${prefs.fontSize}% !important;
        line-height: ${prefs.lineHeight} !important;
        letter-spacing: ${prefs.letterSpacing}em !important;
        font-weight: ${weight} !important;
        ${alignRule}
      }
      body p, body li, body blockquote, body dd, body dt, body td, body th, body figcaption, body div {
        line-height: ${prefs.lineHeight} !important;
      }
      body p, body li, body blockquote, body dd, body dt, body td, body th, body figcaption {
        font-size: 1em !important;
        font-weight: ${weight} !important;
      }
      body h1, body h2, body h3, body h4, body h5, body h6 {
        line-height: 1.25 !important;
        ${familyRule}
      }
      body p {
        text-indent: ${prefs.paragraphIndent}em !important;
        margin-top: 0 !important;
        margin-bottom: ${prefs.paragraphSpacing}em !important;
      }
      ${alignChildrenRule}
    `);
  }

  return rules.join('\n');
}

function effectiveFlow(prefs: ReturnType<typeof resolveEpubPreferences>): 'paginated' | 'scrolled-doc' {
  return prefs.layout === 'scroll' ? 'scrolled-doc' : 'paginated';
}

function effectiveSpread(
  prefs: ReturnType<typeof resolveEpubPreferences>,
  width: number,
): 'none' | 'auto' {
  if (prefs.layout !== 'paginated') return 'none';
  if (prefs.spread !== 'double') return 'none';
  return width >= SPREAD_MIN_WIDTH ? 'auto' : 'none';
}

function contentWindow(contents: Contents): Window | null {
  try {
    return (contents as unknown as { window?: Window }).window ?? null;
  } catch {
    return null;
  }
}

function loadedContents(rendition: Rendition): Contents[] {
  try {
    const raw = rendition.getContents() as unknown;
    return Array.isArray(raw) ? (raw as Contents[]) : raw ? [raw as Contents] : [];
  } catch {
    return [];
  }
}

/**
 * Converte o fator da pinça em um tamanho de fonte discreto (múltiplo do passo
 * do leitor). O encaixe no passo já funciona como zona morta natural contra
 * micro-oscilações dos dedos.
 */
function pinchFontFor(startFont: number, ratio: number): number {
  return clamp(Math.round((startFont * ratio) / FONT_SIZES.step) * FONT_SIZES.step, FONT_SIZES.min, FONT_SIZES.max);
}

export function EpubReader({
  book,
  blob,
  onExit,
  globalSettings,
  onUpdateGlobalSettings,
}: EpubReaderProps) {
  const initialPrefs = useMemo(
    () => resolveEpubPreferences(book.preferences.epub ?? globalSettings.epub),
    // As preferências iniciais são lidas uma única vez ao abrir o livro.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [book.id],
  );
  const initialCfi = useMemo(() => (book.progress.cfi ? book.progress.cfi : null), [book.progress.cfi]);
  const initialPercent = clamp(book.progress.percentage || 0, 0, 1);

  const [prefs, setPrefs] = useState(initialPrefs);
  useMotionPreference(prefs.animations);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  const [gestures, setGestures] = useState<GestureSettings>(globalSettings.gestures);
  const gesturesRef = useRef(gestures);
  gesturesRef.current = gestures;

  const [loading, setLoading] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState('Abrindo EPUB…');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  const [percent, setPercent] = useState(initialPercent);
  const percentRef = useRef(initialPercent);
  const [currentHref, setCurrentHref] = useState('');
  const [currentSection, setCurrentSection] = useState(0);
  const [toc, setToc] = useState<FlatTocItem[]>([]);
  const tocRef = useRef<FlatTocItem[]>([]);
  tocRef.current = toc;
  const [spineLength, setSpineLength] = useState(0);
  const [sheet, setSheet] = useState<SheetKind>(null);
  const [notesTab, setNotesTab] = useState<NotesTab>('bookmarks');
  const [controlsVisible, setControlsVisible] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [resumeNotice, setResumeNotice] = useState<string | null>(
    initialCfi && initialPercent > 0.005 ? formatPercent(initialPercent) : null,
  );
  const [actionError, setActionError] = useState<string | null>(null);

  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [highlights, setHighlights] = useState<HighlightRecord[]>([]);
  const [annotations, setAnnotations] = useState<AnnotationRecord[]>([]);
  const [selection, setSelection] = useState<{ cfi: string; text: string } | null>(null);
  const [highlightColor, setHighlightColor] = useState<HighlightColor>('amarelo');
  const [history, setHistory] = useState<Array<{ cfi: string; label: string; detail: string }>>([]);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const renditionRef = useRef<Rendition | null>(null);
  const epubBookRef = useRef<EpubBook | null>(null);
  const cfiRef = useRef<string | null>(initialCfi);
  const locationsReadyRef = useRef(false);
  const turningRef = useRef(false);
  const turnCounterRef = useRef(0);
  const anchorTimerRef = useRef<number | null>(null);
  const resizeTimerRef = useRef<number | null>(null);
  const tapTimerRef = useRef<number | null>(null);
  const ignoreClickUntilRef = useRef(0);
  const lastTapRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; time: number; interactive: boolean } | null>(null);
  const pinchRef = useRef<EpubPinchState | null>(null);
  const appliedHighlightsRef = useRef<Set<string>>(new Set());
  const appliedFlowRef = useRef<string>('');
  const appliedSpreadRef = useRef<string>('');
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const interactionsRef = useRef<{
    click: (event: MouseEvent, contents?: Contents) => void;
    touchStart: (event: TouchEvent) => void;
    touchMove: (event: TouchEvent) => void;
    touchEnd: (event: TouchEvent) => void;
    touchCancel: () => void;
    selected: (cfiRange: string, contents: Contents) => void;
  }>({
    click: () => undefined,
    touchStart: () => undefined,
    touchMove: () => undefined,
    touchEnd: () => undefined,
    touchCancel: () => undefined,
    selected: () => undefined,
  });

  const { schedule: scheduleSave } = useProgressSaver(book.id);
  const session = useReadingSession(book.id);

  const theme = useMemo(() => resolveEpubTheme(prefs), [prefs]);

  const chapterForHref = useCallback((href: string): string => {
    if (!href) return '';
    const match = tocRef.current.find((item) => hrefMatches(item.href, href));
    return match?.label ?? '';
  }, []);

  const currentChapter = useMemo(() => {
    if (!currentHref) return '';
    return toc.find((item) => hrefMatches(item.href, currentHref))?.label ?? '';
  }, [toc, currentHref]);

  const positionLabel =
    currentChapter || (spineLength > 0 ? `Seção ${Math.min(currentSection + 1, spineLength)} de ${spineLength}` : 'Livro');
  const positionLabelRef = useRef(positionLabel);
  positionLabelRef.current = positionLabel;

  const persistProgress = useCallback(
    (next: BookProgress, delay = 350) => {
      scheduleSave({ progress: next }, delay);
    },
    [scheduleSave],
  );

  const showError = useCallback((message: string) => {
    setActionError(message);
  }, []);

  const turnPage = useCallback(async (direction: 'next' | 'prev') => {
    const rendition = renditionRef.current;
    if (!rendition || turningRef.current) return;
    turningRef.current = true;
    turnCounterRef.current += 1;
    try {
      if (direction === 'next') await rendition.next();
      else await rendition.prev();
    } catch {
      // Chegou ao início/fim ou a seção não pôde ser carregada.
    } finally {
      window.setTimeout(() => {
        turningRef.current = false;
      }, 140);
    }
  }, []);

  const computePercent = useCallback(
    (location: Location, cfi: string): number => {
      const epubBook = epubBookRef.current;
      if (location.atEnd) return 1;
      if (epubBook) {
        try {
          if (epubBook.locations.length() > 0) {
            const value = epubBook.locations.percentageFromCfi(cfi);
            if (typeof value === 'number' && Number.isFinite(value)) return clamp(value, 0, 1);
            if (typeof location.start.percentage === 'number' && Number.isFinite(location.start.percentage)) {
              return clamp(location.start.percentage, 0, 1);
            }
          }
        } catch {
          // Usa a estimativa por seção abaixo.
        }
      }
      const total = Math.max(1, spineLength || book.metadata.chapterCount || 1);
      const index = typeof location.start.index === 'number' ? location.start.index : 0;
      return clamp(index / total, 0, 1);
    },
    [book.metadata.chapterCount, spineLength],
  );

  const pushCssToContents = useCallback((next: ReturnType<typeof resolveEpubPreferences>) => {
    const rendition = renditionRef.current;
    if (!rendition) return;
    const css = buildEpubCss(next);
    for (const content of loadedContents(rendition)) {
      try {
        content.addStylesheetCss(css, 'estante-reader');
        (content as unknown as { expand?: () => void }).expand?.();
      } catch {
        // Conteúdo pode ter sido descarregado enquanto o usuário ajusta.
      }
    }
  }, []);

  const applyPreferences = useCallback(
    (patch: Partial<ReturnType<typeof resolveEpubPreferences>>) => {
      const next = resolveEpubPreferences({ ...prefsRef.current, ...patch });
      const previous = prefsRef.current;
      prefsRef.current = next;
      setPrefs(next);
      scheduleSave({ preferences: { ...book.preferences, epub: next } }, 200);

      const rendition = renditionRef.current;
      if (!rendition) return;

      // Atualiza o CSS imediatamente nos documentos já carregados.
      pushCssToContents(next);

      const structural =
        next.layout !== previous.layout ||
        next.spread !== previous.spread ||
        next.margin !== previous.margin ||
        next.columnWidth !== previous.columnWidth;
      const turnAtChange = turnCounterRef.current;
      const anchor = cfiRef.current;
      if (anchor) {
        if (anchorTimerRef.current !== null) window.clearTimeout(anchorTimerRef.current);
        anchorTimerRef.current = window.setTimeout(
          () => {
            anchorTimerRef.current = null;
            const active = renditionRef.current;
            if (!active || turnCounterRef.current !== turnAtChange) return;
            try {
              if (structural) {
                (active as unknown as { resize?: () => void }).resize?.();
              }
              void active.display(anchor).catch(() => undefined);
            } catch {
              // Mantém a posição atual.
            }
          },
          structural ? 220 : 180,
        );
      }
    },
    [book.preferences, pushCssToContents, scheduleSave],
  );

  // Mantém o fluxo (paginação/rolagem) e o spread (1/2 páginas) sincronizados.
  useEffect(() => {
    if (!ready) return;
    const rendition = renditionRef.current;
    if (!rendition) return;
    const width = viewportWidth || viewportRef.current?.clientWidth || window.innerWidth;
    const wantFlow = effectiveFlow(prefs);
    const wantSpread = effectiveSpread(prefs, width);
    let changed = false;
    try {
      if (appliedFlowRef.current !== wantFlow) {
        rendition.flow(wantFlow);
        appliedFlowRef.current = wantFlow;
        changed = true;
      }
      if (appliedSpreadRef.current !== wantSpread) {
        rendition.spread(wantSpread, SPREAD_MIN_WIDTH);
        appliedSpreadRef.current = wantSpread;
        changed = true;
      }
    } catch {
      // Tenta novamente no próximo ajuste.
    }
    if (!changed) return;
    const anchor = cfiRef.current;
    if (!anchor) return;
    const timer = window.setTimeout(() => {
      const active = renditionRef.current;
      if (!active) return;
      try {
        (active as unknown as { resize?: () => void }).resize?.();
        void active.display(anchor).catch(() => undefined);
      } catch {
        // Mantém a posição atual.
      }
    }, 160);
    return () => window.clearTimeout(timer);
  }, [prefs, ready, viewportWidth]);

  // Carrega marcadores, destaques e anotações do livro.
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

  // Insere os destaques salvos no rendition assim que o livro fica pronto.
  useEffect(() => {
    if (!ready) return;
    const rendition = renditionRef.current;
    if (!rendition) return;
    for (const highlight of highlights) {
      if (!highlight.cfi || appliedHighlightsRef.current.has(highlight.id)) continue;
      try {
        const color = HIGHLIGHT_COLORS[highlight.color] ?? HIGHLIGHT_COLORS.amarelo;
        rendition.annotations.add(
          'highlight',
          highlight.cfi,
          { id: highlight.id },
          undefined,
          'estante-highlight',
          { fill: color.hex, 'fill-opacity': '0.38', 'mix-blend-mode': 'multiply' },
        );
        appliedHighlightsRef.current.add(highlight.id);
      } catch {
        // CFI inválido ou seção ainda não renderizada: o destaque continua listado.
      }
    }
  }, [highlights, ready]);

  // Abre e renderiza o EPUB.
  useEffect(() => {
    let cancelled = false;
    let openedBook: EpubBook | null = null;
    let rendition: Rendition | null = null;
    const container = stageRef.current;

    setLoading(true);
    setReady(false);
    setLoadError(null);
    setLoadingDetail('Abrindo EPUB…');
    setPercent(initialPercent);
    percentRef.current = initialPercent;
    cfiRef.current = initialCfi;
    locationsReadyRef.current = false;
    turnCounterRef.current = 0;
    appliedHighlightsRef.current = new Set();
    appliedFlowRef.current = '';
    appliedSpreadRef.current = '';
    setSelection(null);
    if (container) container.innerHTML = '';

    void (async () => {
      try {
        const buffer = await blob.arrayBuffer();
        if (cancelled) return;
        const epubBook = ePub(buffer);
        openedBook = epubBook;
        epubBookRef.current = epubBook;
        await epubBook.ready;
        if (cancelled) return;

        setLoadingDetail('Preparando leitura…');

        let tocItems: FlatTocItem[] = [];
        try {
          const navigation = await epubBook.loaded.navigation;
          tocItems = flattenToc((navigation?.toc ?? []) as NavItem[]);
        } catch {
          tocItems = [];
        }
        if (cancelled) return;
        setToc(tocItems);
        tocRef.current = tocItems;

        const spineItems = (epubBook.spine as unknown as { spineItems?: unknown[] })?.spineItems;
        const totalSections = Array.isArray(spineItems) ? spineItems.length : 0;
        setSpineLength(totalSections);

        if (!container) throw new Error('Área de leitura indisponível.');

        const prefsNow = prefsRef.current;
        const widthNow = viewportRef.current?.clientWidth || window.innerWidth;
        const flowNow = effectiveFlow(prefsNow);
        const spreadNow = effectiveSpread(prefsNow, widthNow);

        rendition = epubBook.renderTo(container, {
          width: '100%',
          height: '100%',
          flow: flowNow,
          manager: 'default',
          spread: spreadNow,
          minSpreadWidth: SPREAD_MIN_WIDTH,
          allowScriptedContent: false,
          resizeOnOrientationChange: true,
        });
        renditionRef.current = rendition;
        appliedFlowRef.current = flowNow;
        appliedSpreadRef.current = spreadNow;

        // CSS e ouvintes de gesto em cada novo documento carregado pelo epub.js.
        rendition.hooks.content.register((contents: Contents) => {
          try {
            contents.addStylesheetCss(buildEpubCss(prefsRef.current), 'estante-reader');
          } catch {
            // O iframe continua em sandbox mesmo se o CSS falhar.
          }
          const win = contentWindow(contents);
          const doc = win?.document;
          if (!win || !doc) return;
          try {
            doc.addEventListener(
              'click',
              (event) => {
                interactionsRef.current.click(event as MouseEvent, contents);
              },
              true,
            );
            doc.addEventListener(
              'touchstart',
              (event) => {
                interactionsRef.current.touchStart(event as TouchEvent);
              },
              { passive: true },
            );
            doc.addEventListener(
              'touchmove',
              (event) => {
                interactionsRef.current.touchMove(event as TouchEvent);
              },
              { passive: false },
            );
            // Safari no iOS dispara eventos de gesto para a pinça da página; o leitor
            // trata a pinça como ajuste de tamanho de texto, não como zoom do navegador.
            doc.addEventListener('gesturestart', (event) => event.preventDefault(), { passive: false });
            doc.addEventListener('gesturechange', (event) => event.preventDefault(), { passive: false });
            doc.addEventListener(
              'touchend',
              (event) => {
                interactionsRef.current.touchEnd(event as TouchEvent);
              },
              { passive: true },
            );
            doc.addEventListener('touchcancel', () => {
              interactionsRef.current.touchCancel();
            });
          } catch {
            // Documento em sandbox restrito: os botões continuam funcionando.
          }
        });

        rendition.on('selected', (cfiRange: string, contents: Contents) => {
          interactionsRef.current.selected(cfiRange, contents);
        });

        rendition.on('markClicked', (cfiRange: string, data?: { id?: string }) => {
          if (cancelled) return;
          // Abre a lista de destaques/notas para o trecho tocado.
          void cfiRange;
          void data;
          setNotesTab('notes');
          setSheet('notes');
        });

        rendition.on('relocated', (location: Location) => {
          if (cancelled || !location || !location.start) return;
          const cfi = location.start.cfi;
          if (!cfi) return;
          cfiRef.current = cfi;
          const href = location.start.href || '';
          setCurrentHref(href);
          if (typeof location.start.index === 'number') setCurrentSection(location.start.index);
          const pct = computePercent(location, cfi);
          percentRef.current = pct;
          setPercent(pct);
          const chapter = chapterForHref(href);
          const label =
            chapter ||
            (totalSections > 0
              ? `Seção ${Math.min((location.start.index ?? 0) + 1, totalSections)} de ${totalSections}`
              : `Posição ${formatPercent(pct)}`);
          setHistory((previous) => {
            if (previous[0]?.cfi === cfi) return previous;
            return [{ cfi, label, detail: formatPercent(pct) }, ...previous].slice(0, 20);
          });
          persistProgress({
            percentage: pct,
            cfi,
            ...(typeof location.start.location === 'number' && location.start.location >= 0
              ? { location: location.start.location }
              : {}),
            updatedAt: Date.now(),
          });
        });

        // Exibe a posição salva; se o CFI antigo for inválido, começa do início.
        let displayed = false;
        if (initialCfi) {
          try {
            await rendition.display(initialCfi);
            displayed = true;
          } catch {
            displayed = false;
          }
        }
        if (!displayed) await rendition.display();
        if (cancelled) return;
        if (!displayed) cfiRef.current = null;

        setReady(true);
        setLoading(false);

        // Gera a tabela de localizações em segundo plano para uma porcentagem fiel.
        try {
          const locations = epubBook.locations;
          void locations
            .generate(1650)
            .then(() => {
              if (cancelled || !renditionRef.current) return;
              locationsReadyRef.current = true;
              const cfi = cfiRef.current;
              if (!cfi) return;
              const pct = clamp(locations.percentageFromCfi(cfi) || 0, 0, 1);
              percentRef.current = pct;
              setPercent(pct);
              const location = locations.locationFromCfi(cfi) as unknown;
              persistProgress({
                percentage: pct,
                cfi,
                ...(typeof location === 'number' && Number.isFinite(location) ? { location } : {}),
                updatedAt: Date.now(),
              });
            })
            .catch(() => undefined);
        } catch {
          // A estimativa por seção continua funcionando.
        }
      } catch (error) {
        if (cancelled) return;
        setLoadError(describeError(error, 'Não foi possível abrir este EPUB. O arquivo pode estar corrompido.'));
        setLoading(false);
        setReady(false);
      }
    })();

    return () => {
      cancelled = true;
      if (anchorTimerRef.current !== null) window.clearTimeout(anchorTimerRef.current);
      if (resizeTimerRef.current !== null) window.clearTimeout(resizeTimerRef.current);
      if (tapTimerRef.current !== null) window.clearTimeout(tapTimerRef.current);
      if (pinchRef.current?.rafId !== null && pinchRef.current?.rafId !== undefined) {
        window.cancelAnimationFrame(pinchRef.current.rafId);
      }
      anchorTimerRef.current = null;
      resizeTimerRef.current = null;
      tapTimerRef.current = null;
      pinchRef.current = null;
      touchStartRef.current = null;
      // Arma antes de destruir: a rejeição pendente chega depois, de forma assíncrona.
      armEpubTeardownGuard();
      try {
        rendition?.destroy();
      } catch {
        // Ignora falhas ao desmontar um rendition parcialmente inicializado.
      }
      try {
        openedBook?.destroy();
      } catch {
        // Idem.
      }
      if (renditionRef.current === rendition) renditionRef.current = null;
      if (epubBookRef.current === openedBook) epubBookRef.current = null;
      if (container) container.innerHTML = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blob, book.id, loadAttempt]);

  // Reajusta o EPUB quando a área visível muda (rotação, teclado, painéis).
  useEffect(() => {
    const element = viewportRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    let lastWidth = element.clientWidth;
    let lastHeight = element.clientHeight;
    const observer = new ResizeObserver(() => {
      const width = element.clientWidth;
      const height = element.clientHeight;
      if (width < 40 || height < 40) return;
      setViewportWidth((current) => (Math.abs(current - width) < 2 ? current : width));
      if (Math.abs(width - lastWidth) < 2 && Math.abs(height - lastHeight) < 2) return;
      lastWidth = width;
      lastHeight = height;
      if (resizeTimerRef.current !== null) window.clearTimeout(resizeTimerRef.current);
      resizeTimerRef.current = window.setTimeout(() => {
        resizeTimerRef.current = null;
        const rendition = renditionRef.current;
        if (!rendition || !readyRef.current) return;
        try {
          // A tipagem do epub.js exige argumentos, mas a implementação real mede
          // o contêiner quando eles são omitidos.
          (rendition as unknown as { resize: (width?: number, height?: number) => void }).resize();
        } catch {
          // Tenta novamente no próximo redimensionamento.
        }
      }, 180);
    });
    observer.observe(element);
    setViewportWidth(element.clientWidth || window.innerWidth);
    return () => {
      observer.disconnect();
      if (resizeTimerRef.current !== null) {
        window.clearTimeout(resizeTimerRef.current);
        resizeTimerRef.current = null;
      }
    };
  }, [ready]);

  // Tela cheia real quando suportada (iPhone Safari não expõe a API).
  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // Aviso de retomada some sozinho.
  useEffect(() => {
    if (resumeNotice === null) return;
    const timer = window.setTimeout(() => setResumeNotice(null), 3800);
    return () => window.clearTimeout(timer);
  }, [resumeNotice]);

  useEffect(() => {
    if (actionError === null) return;
    const timer = window.setTimeout(() => setActionError(null), 4500);
    return () => window.clearTimeout(timer);
  }, [actionError]);

  const toggleControls = useCallback(() => setControlsVisible((value) => !value), []);
  const showControls = useCallback(() => setControlsVisible(true), []);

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
      toggleControls();
    }
  }, [toggleControls]);

  const performTap = useCallback(
    (x: number, contents?: Contents) => {
      const currentGestures = gesturesRef.current;
      if (!currentGestures.enabled) return;
      if (contents) {
        const win = contentWindow(contents);
        const selectionInFrame = win?.getSelection?.();
        if (selectionInFrame && !selectionInFrame.isCollapsed && String(selectionInFrame).trim().length > 0) return;
      }
      const frameWidth = contents ? contentWindow(contents)?.innerWidth ?? 0 : 0;
      const width = frameWidth || viewportRef.current?.clientWidth || 1;
      const ratio = x / Math.max(1, width);
      if (ratio < 0.28) {
        if (currentGestures.tapNavigation) void turnPage('prev');
        return;
      }
      if (ratio > 0.72) {
        if (currentGestures.tapNavigation) void turnPage('next');
        return;
      }
      if (currentGestures.tapCenterControls) toggleControls();
    },
    [toggleControls, turnPage],
  );

  const handleContentClick = useCallback(
    (event: MouseEvent, contents?: Contents) => {
      if (performance.now() < ignoreClickUntilRef.current) return;
      const target = event.target as Element | null;
      if (target && typeof target.closest === 'function' && target.closest('a, button, input, select, textarea, label')) {
        return;
      }
      if (contents) {
        const win = contentWindow(contents);
        const frameSelection = win?.getSelection?.();
        if (frameSelection && !frameSelection.isCollapsed && String(frameSelection).trim().length > 0) return;
      }
      performTap(event.clientX, contents);
    },
    [performTap],
  );

  const handleContentTouchStart = useCallback((event: TouchEvent) => {
    const touches = event.touches;
    if (touches.length >= 2) {
      if (!pinchRef.current) {
        const dx = touches[0].clientX - touches[1].clientX;
        const dy = touches[0].clientY - touches[1].clientY;
        const distance = Math.hypot(dx, dy);
        touchStartRef.current = null;
        if (tapTimerRef.current !== null) {
          window.clearTimeout(tapTimerRef.current);
          tapTimerRef.current = null;
        }
        lastTapRef.current = null;
        if (gesturesRef.current.enabled && gesturesRef.current.pinchZoom && distance > 10) {
          pinchRef.current = {
            startDistance: distance,
            startFont: prefsRef.current.fontSize,
            lastRatio: 1,
            anchorCfi: cfiRef.current,
            appliedFont: prefsRef.current.fontSize,
            liveChanged: false,
            pendingFont: null,
            rafId: null,
          };
        }
      }
      return;
    }
    const touch = event.changedTouches?.[0] ?? touches?.[0];
    if (!touch) return;
    if (!pinchRef.current) {
      const target = event.target;
      const interactive =
        target instanceof Element &&
        Boolean(target.closest('a, button, input, select, textarea, label, audio, video, [role="button"]'));
      touchStartRef.current = { x: touch.clientX, y: touch.clientY, time: performance.now(), interactive };
    }
  }, []);

  const handleContentTouchMove = useCallback(
    (event: TouchEvent) => {
      const touches = event.touches;
      const pinch = pinchRef.current;
      if (!pinch || touches.length < 2) return;
      // Impede que a pinça seja interpretada como zoom da página pelo Safari.
      if (event.cancelable) event.preventDefault();
      if (!gesturesRef.current.enabled || !gesturesRef.current.pinchZoom) return;
      const dx = touches[0].clientX - touches[1].clientX;
      const dy = touches[0].clientY - touches[1].clientY;
      const distance = Math.hypot(dx, dy);
      if (pinch.startDistance <= 0) return;
      pinch.lastRatio = distance / pinch.startDistance;
      pinch.pendingFont = pinchFontFor(pinch.startFont, pinch.lastRatio);
      if (pinch.rafId !== null) return;
      pinch.rafId = window.requestAnimationFrame(() => {
        const current = pinchRef.current;
        if (!current || current !== pinch) return;
        current.rafId = null;
        const nextFont = current.pendingFont;
        current.pendingFont = null;
        if (nextFont === null || nextFont === current.appliedFont) return;
        if (!gesturesRef.current.enabled || !gesturesRef.current.pinchZoom) return;
        current.appliedFont = nextFont;
        current.liveChanged = true;
        // Prévia ao vivo: reflui o texto durante a pinça sem gravar preferências
        // a cada passo; o valor final é confirmado ao soltar os dedos.
        pushCssToContents(
          resolveEpubPreferences({
            ...prefsRef.current,
            fontSize: nextFont,
            preserveOriginal: false,
          }),
        );
      });
    },
    [pushCssToContents],
  );

  const handleContentTouchEnd = useCallback(
    (event: TouchEvent) => {
      const pinch = pinchRef.current;
      if (pinch) {
        // Enquanto houver pelo menos dois dedos na tela, a pinça continua.
        if (event.touches.length >= 2) return;
        pinchRef.current = null;
        if (pinch.rafId !== null) {
          window.cancelAnimationFrame(pinch.rafId);
          pinch.rafId = null;
        }
        ignoreClickUntilRef.current = performance.now() + 500;
        touchStartRef.current = null;
        const enabled = gesturesRef.current.enabled && gesturesRef.current.pinchZoom;
        const nextFont = pinchFontFor(pinch.startFont, pinch.lastRatio);
        if (enabled && nextFont !== pinch.startFont) {
          // Confirma o tamanho final e volta à posição de leitura do início da pinça.
          if (pinch.anchorCfi) cfiRef.current = pinch.anchorCfi;
          applyPreferences({ fontSize: nextFont, preserveOriginal: false });
        } else if (pinch.liveChanged) {
          // A pinça voltou ao tamanho inicial (ou foi desativada): restaura o CSS salvo.
          if (pinch.anchorCfi) cfiRef.current = pinch.anchorCfi;
          pushCssToContents(prefsRef.current);
        }
        return;
      }

      const start = touchStartRef.current;
      touchStartRef.current = null;
      const touch = event.changedTouches?.[0];
      if (!start || !touch) return;
      // Links, botões e mídia do livro continuam com o comportamento nativo.
      if (start.interactive) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      const elapsed = performance.now() - start.time;
      const currentGestures = gesturesRef.current;
      ignoreClickUntilRef.current = performance.now() + 450;

      if (Math.abs(dx) >= 48 && Math.abs(dy) < Math.abs(dx) * 0.75 && elapsed < 900) {
        if (currentGestures.enabled && currentGestures.swipeNavigation) {
          if (tapTimerRef.current !== null) {
            window.clearTimeout(tapTimerRef.current);
            tapTimerRef.current = null;
          }
          lastTapRef.current = null;
          void turnPage(dx < 0 ? 'next' : 'prev');
        }
        return;
      }

      if (Math.abs(dx) > 14 || Math.abs(dy) > 14 || elapsed > 600) return;
      if (!currentGestures.enabled) return;

      const now = performance.now();
      const previousTap = lastTapRef.current;
      if (
        previousTap &&
        currentGestures.doubleTapZoom &&
        now - previousTap.time < 340 &&
        Math.hypot(touch.clientX - previousTap.x, touch.clientY - previousTap.y) < 36
      ) {
        if (tapTimerRef.current !== null) {
          window.clearTimeout(tapTimerRef.current);
          tapTimerRef.current = null;
        }
        lastTapRef.current = null;
        const currentFont = prefsRef.current.fontSize;
        const nextFont = currentFont > 100 ? 100 : clamp(currentFont + ZOOM_FONT_STEP * 3, FONT_SIZES.min, FONT_SIZES.max);
        applyPreferences({ fontSize: nextFont, preserveOriginal: false });
        return;
      }
      lastTapRef.current = { x: touch.clientX, y: touch.clientY, time: now };

      const clientX = touch.clientX;
      if (currentGestures.doubleTapZoom) {
        if (tapTimerRef.current !== null) window.clearTimeout(tapTimerRef.current);
        tapTimerRef.current = window.setTimeout(() => {
          tapTimerRef.current = null;
          performTap(clientX);
        }, 240);
      } else {
        performTap(clientX);
      }
    },
    [applyPreferences, performTap, turnPage],
  );

  const handleContentTouchCancel = useCallback(() => {
    const pinch = pinchRef.current;
    if (pinch) {
      if (pinch.rafId !== null) window.cancelAnimationFrame(pinch.rafId);
      if (pinch.liveChanged) pushCssToContents(prefsRef.current);
    }
    pinchRef.current = null;
    touchStartRef.current = null;
  }, [pushCssToContents]);

  const handleSelected = useCallback((cfiRange: string, contents: Contents) => {
    try {
      const win = contentWindow(contents);
      const text = (win?.getSelection?.()?.toString() ?? '').replace(/\s+/g, ' ').trim();
      if (!cfiRange || !text) {
        setSelection(null);
        return;
      }
      setSelection({ cfi: cfiRange, text: text.slice(0, 4000) });
    } catch {
      setSelection(null);
    }
  }, []);

  interactionsRef.current = {
    click: handleContentClick,
    touchStart: handleContentTouchStart,
    touchMove: handleContentTouchMove,
    touchEnd: handleContentTouchEnd,
    touchCancel: handleContentTouchCancel,
    selected: handleSelected,
  };

  const displayCfi = useCallback((cfi: string) => {
    const rendition = renditionRef.current;
    if (!rendition) return;
    turnCounterRef.current += 1;
    try {
      void rendition.display(cfi).catch(() => {
        setActionError('Não foi possível ir para esta posição do livro.');
      });
    } catch {
      setActionError('Não foi possível ir para esta posição do livro.');
    }
  }, []);

  const goToTocItem = useCallback(
    (item: FlatTocItem) => {
      setSheet(null);
      if (!renditionRef.current) return;
      turnCounterRef.current += 1;
      try {
        void renditionRef.current.display(item.href).catch(() => {
          setActionError('Não foi possível abrir esta seção do sumário.');
        });
      } catch {
        setActionError('Não foi possível abrir esta seção do sumário.');
      }
    },
    [],
  );

  // Atalhos de teclado.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (sheet !== null || !ready) return;
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown') {
        event.preventDefault();
        void turnPage('next');
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        void turnPage('prev');
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        applyPreferences({
          fontSize: clamp(prefsRef.current.fontSize + FONT_SIZES.step, FONT_SIZES.min, FONT_SIZES.max),
          preserveOriginal: false,
        });
      } else if (event.key === '-' || event.key === '_') {
        event.preventDefault();
        applyPreferences({
          fontSize: clamp(prefsRef.current.fontSize - FONT_SIZES.step, FONT_SIZES.min, FONT_SIZES.max),
          preserveOriginal: false,
        });
      } else if (event.key === 'f' || event.key === 'F') {
        event.preventDefault();
        void toggleFullscreen();
      } else if (event.key === 'h' || event.key === 'H') {
        event.preventDefault();
        toggleControls();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [applyPreferences, ready, sheet, toggleControls, toggleFullscreen, turnPage]);

  // --------------------------------------------------------------- Anotações
  const refreshBookmarks = useCallback(async () => {
    try {
      setBookmarks(await listBookmarks(book.id));
    } catch {
      showError('Não foi possível carregar os marcadores.');
    }
  }, [book.id, showError]);

  const remainingMs = useMemo(
    () => estimateRemainingMs(percent, session.totalWithCurrentMs),
    [percent, session.totalWithCurrentMs],
  );

  const handleAddBookmark = useCallback(
    (input: { label: string; note?: string }) => {
      const cfi = cfiRef.current;
      if (!cfi) {
        showError('A posição atual ainda não está pronta para ser marcada.');
        return;
      }
      const bookmark: BookmarkRecord = {
        id: createId(),
        bookId: book.id,
        label: input.label,
        ...(input.note ? { note: input.note } : {}),
        createdAt: Date.now(),
        cfi,
        percentage: percentRef.current,
        ...(currentChapter ? { chapter: currentChapter } : {}),
      };
      setBookmarks((current) => [bookmark, ...current]);
      void saveBookmark(bookmark).then(refreshBookmarks).catch(() => showError('Não foi possível salvar o marcador.'));
    },
    [book.id, currentChapter, refreshBookmarks, showError],
  );

  const handleDeleteBookmark = useCallback(
    (id: string) => {
      setBookmarks((current) => current.filter((item) => item.id !== id));
      void deleteBookmark(id).catch(() => showError('Não foi possível excluir o marcador.'));
    },
    [showError],
  );

  const handleGoToBookmark = useCallback(
    (bookmark: BookmarkRecord) => {
      if (bookmark.cfi) displayCfi(bookmark.cfi);
    },
    [displayCfi],
  );

  const handleGoToHighlight = useCallback(
    (highlight: HighlightRecord) => {
      if (highlight.cfi) displayCfi(highlight.cfi);
    },
    [displayCfi],
  );

  const handleGoToHistory = useCallback(
    (id: string) => {
      displayCfi(id);
    },
    [displayCfi],
  );

  const removeHighlightAnnotation = useCallback((highlight: HighlightRecord) => {
    if (!highlight.cfi) return;
    const rendition = renditionRef.current;
    if (!rendition) return;
    try {
      rendition.annotations.remove(highlight.cfi, 'highlight');
      appliedHighlightsRef.current.delete(highlight.id);
    } catch {
      // O destaque já não estava visível na seção atual.
    }
  }, []);

  const handleDeleteHighlight = useCallback(
    (id: string) => {
      const target = highlights.find((item) => item.id === id);
      if (target) removeHighlightAnnotation(target);
      setHighlights((current) => current.filter((item) => item.id !== id));
      setAnnotations((current) => current.filter((item) => item.highlightId !== id));
      void deleteHighlight(id).catch(() => showError('Não foi possível excluir o destaque.'));
    },
    [highlights, removeHighlightAnnotation, showError],
  );

  const saveSelectedHighlight = useCallback(() => {
    const current = selection;
    if (!current) return;
    const text = current.text.trim();
    if (!text) return;
    const now = Date.now();
    const highlight: HighlightRecord = {
      id: createId(),
      bookId: book.id,
      cfi: current.cfi,
      text,
      color: highlightColor,
      ...(currentChapter ? { chapter: currentChapter } : {}),
      createdAt: now,
      updatedAt: now,
    };
    setHighlights((previous) => [highlight, ...previous]);
    const rendition = renditionRef.current;
    if (rendition) {
      try {
        const color = HIGHLIGHT_COLORS[highlight.color] ?? HIGHLIGHT_COLORS.amarelo;
        rendition.annotations.add(
          'highlight',
          current.cfi,
          { id: highlight.id },
          undefined,
          'estante-highlight',
          { fill: color.hex, 'fill-opacity': '0.38', 'mix-blend-mode': 'multiply' },
        );
        appliedHighlightsRef.current.add(highlight.id);
      } catch {
        // O destaque ainda aparece na lista de notas mesmo sem marcação visual.
      }
      try {
        const raw = rendition.getContents() as unknown;
        const contents = Array.isArray(raw) ? (raw as Contents[]) : raw ? [raw as Contents] : [];
        for (const content of contents) contentWindow(content)?.getSelection?.()?.removeAllRanges();
      } catch {
        // Ignora seleção de conteúdo já descarregado.
      }
    }
    setSelection(null);
    void saveHighlight(highlight)
      .then(() => {
        setNotesTab('notes');
        setSheet('notes');
      })
      .catch(() => {
        showError('Não foi possível salvar o destaque.');
      });
  }, [book.id, currentChapter, highlightColor, selection, showError]);

  const cancelSelection = useCallback(() => {
    setSelection(null);
    try {
      const rendition = renditionRef.current;
      if (!rendition) return;
      const raw = rendition.getContents() as unknown;
      const contents = Array.isArray(raw) ? (raw as Contents[]) : raw ? [raw as Contents] : [];
      for (const content of contents) contentWindow(content)?.getSelection?.()?.removeAllRanges();
    } catch {
      // Ignora.
    }
  }, []);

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
      void saveAnnotation(annotation).catch(() => showError('Não foi possível salvar a anotação.'));
    },
    [book.id, showError],
  );

  const handleUpdateAnnotation = useCallback(
    (id: string, text: string) => {
      const existing = annotations.find((item) => item.id === id);
      if (!existing) return;
      const updated: AnnotationRecord = { ...existing, text, updatedAt: Date.now() };
      setAnnotations((current) => current.map((item) => (item.id === id ? updated : item)));
      void saveAnnotation(updated).catch(() => showError('Não foi possível salvar a anotação.'));
    },
    [annotations, showError],
  );

  const handleDeleteAnnotation = useCallback(
    (id: string) => {
      setAnnotations((current) => current.filter((item) => item.id !== id));
      void deleteAnnotation(id).catch(() => showError('Não foi possível excluir a anotação.'));
    },
    [showError],
  );

  const handleChangeGestures = useCallback(
    (patch: Partial<GestureSettings>) => {
      const next = { ...gesturesRef.current, ...patch };
      gesturesRef.current = next;
      setGestures(next);
      void onUpdateGlobalSettings({ gestures: next });
    },
    [onUpdateGlobalSettings],
  );

  const openNotes = (tab: NotesTab) => {
    setNotesTab(tab);
    setSheet('notes');
  };

  const historyEntries: ReaderHistoryEntry[] = useMemo(
    () => history.map((entry) => ({ id: entry.cfi, label: entry.label, detail: entry.detail })),
    [history],
  );

  return (
    <div
      className={`reader-shell epub-reader ${controlsVisible ? '' : 'controls-hidden'}`}
      data-testid="epub-reader"
      style={
        {
          '--epub-bg': theme.background,
          '--epub-fg': theme.foreground,
          '--epub-muted': theme.muted,
          '--epub-link': theme.link,
        } as React.CSSProperties
      }
    >
      {controlsVisible ? (
        <ReaderTopBar
          title={book.title}
          subtitle={`EPUB${book.author ? ` · ${book.author}` : ''}`}
          onBack={onExit}
          actions={
            <>
              <button
                type="button"
                className="reader-icon-btn reader-text-btn"
                onClick={() => setSheet('toc')}
                disabled={!ready}
                aria-label="Abrir sumário"
                data-testid="epub-toc-button"
              >
                <ListTree size={20} aria-hidden="true" />
                <span>Sumário</span>
              </button>
              <button
                type="button"
                className="reader-icon-btn"
                onClick={() => openNotes('bookmarks')}
                disabled={!ready}
                aria-label="Marcadores e notas"
                title="Marcadores e notas"
                data-testid="epub-notes-button"
              >
                <Bookmark size={20} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="reader-icon-btn reader-text-btn"
                onClick={() => setSheet('settings')}
                disabled={!ready}
                aria-label="Aparência do texto"
                title="Aparência do texto"
                data-testid="epub-appearance-button"
              >
                <SlidersHorizontal size={20} aria-hidden="true" />
                <span>Aa</span>
              </button>
            </>
          }
        />
      ) : null}
      <div className="reader-progress-top" aria-hidden="true">
        <span style={{ width: `${Math.round(percent * 100)}%` }} />
      </div>

      <main className="reader-main epub-main">
        <div className="epub-viewport" ref={viewportRef}>
          <div className={`epub-stage ${ready ? 'is-ready' : ''}`} ref={stageRef} data-testid="epub-stage" />

          <div
            className="reader-brightness-layer"
            style={{ opacity: clamp(1 - prefs.brightness, 0, 0.65) }}
            aria-hidden="true"
          />

          {loading ? (
            <div className="reader-status epub-status">
              <Spinner size={30} label={loadingDetail} />
            </div>
          ) : null}

          {loadError ? (
            <div className="reader-error epub-error" role="alert">
              <span className="reader-error-icon" aria-hidden="true">
                <AlertCircle size={28} />
              </span>
              <h2>Não foi possível abrir este EPUB</h2>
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
          ) : null}

          {ready && resumeNotice !== null ? (
            <div className="reader-notice" role="status">
              <RotateCcw size={15} aria-hidden="true" />
              Retomado de {resumeNotice}
            </div>
          ) : null}

          {actionError ? (
            <div className="reader-notice is-error" role="alert">
              <AlertCircle size={15} aria-hidden="true" />
              {actionError}
            </div>
          ) : null}

          {selection ? (
            <div
              className="selection-toolbar epub-selection-toolbar"
              role="toolbar"
              aria-label="Destacar trecho selecionado"
              data-testid="epub-selection-toolbar"
              onMouseDown={(event) => event.preventDefault()}
            >
              <span className="selection-preview">
                “{selection.text.slice(0, 70)}
                {selection.text.length > 70 ? '…' : ''}”
              </span>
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
              <div className="selection-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-small"
                  onClick={saveSelectedHighlight}
                  data-testid="epub-highlight-save"
                >
                  Destacar seleção
                </button>
                <button type="button" className="btn btn-ghost btn-small" onClick={cancelSelection}>
                  Cancelar
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </main>

      {!controlsVisible ? (
        <button type="button" className="reader-show-controls" onClick={showControls} aria-label="Mostrar controles">
          <Eye size={18} aria-hidden="true" />
        </button>
      ) : null}

      {ready && controlsVisible ? (
        <footer className="reader-bottombar epub-bottombar">
          <div className="epub-progress-line" aria-hidden="true">
            <span style={{ width: `${Math.round(percent * 100)}%` }} />
          </div>
          <div className="epub-nav-row">
            <button
              type="button"
              className="reader-icon-btn"
              onClick={() => void turnPage('prev')}
              aria-label="Página anterior"
              data-testid="epub-prev"
            >
              <ChevronLeft size={26} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="epub-position"
              onClick={() => setSheet('toc')}
              aria-label="Abrir sumário e posição"
            >
              <span className="epub-percent" data-testid="epub-percent">
                {formatPercent(percent)}
              </span>
              <span className="epub-chapter" data-testid="epub-chapter">
                {positionLabel}
              </span>
              {remainingMs !== null ? (
                <span className="epub-remaining" data-testid="epub-remaining">
                  ~{formatDuration(remainingMs)} restantes
                </span>
              ) : null}
            </button>
            <button
              type="button"
              className="reader-icon-btn"
              onClick={() => void turnPage('next')}
              aria-label="Próxima página"
              data-testid="epub-next"
            >
              <ChevronRight size={26} aria-hidden="true" />
            </button>
          </div>
        </footer>
      ) : null}

      <Sheet open={sheet === 'toc'} onClose={() => setSheet(null)} labelledBy="toc-title" className="toc-sheet">
        <div className="sheet-header">
          <div>
            <span className="eyebrow">Navegação</span>
            <h2 id="toc-title">Sumário</h2>
          </div>
          <button type="button" className="icon-btn subtle" onClick={() => setSheet(null)} aria-label="Fechar sumário">
            <span aria-hidden="true">×</span>
          </button>
        </div>
        {toc.length === 0 ? (
          <div className="toc-empty">
            <ListTree size={28} aria-hidden="true" />
            <p>Este EPUB não possui um sumário navegável. Use os botões de página para avançar pela leitura.</p>
          </div>
        ) : (
          <nav className="toc-list" aria-label="Capítulos do livro">
            {toc.map((item) => {
              const active = Boolean(currentHref) && hrefMatches(item.href, currentHref);
              return (
                <button
                  key={item.key}
                  type="button"
                  className={`toc-item ${active ? 'is-active' : ''}`}
                  style={{ paddingLeft: `${18 + Math.min(item.depth, 5) * 16}px` }}
                  onClick={() => goToTocItem(item)}
                  aria-current={active ? 'location' : undefined}
                  data-testid="toc-item"
                >
                  <span className="toc-item-label">{item.label}</span>
                  {active ? <span className="toc-current-dot" aria-hidden="true" /> : null}
                </button>
              );
            })}
          </nav>
        )}
      </Sheet>

      <ReaderSettingsSheet
        open={sheet === 'settings'}
        onClose={() => setSheet(null)}
        format="epub"
        epub={prefs}
        pdf={DEFAULT_PDF}
        comic={DEFAULT_COMIC}
        gestures={gestures}
        viewportWidth={viewportWidth || window.innerWidth}
        fullscreen={fullscreen}
        onChangeEpub={applyPreferences}
        onChangePdf={() => undefined}
        onChangeComic={() => undefined}
        onChangeGestures={handleChangeGestures}
        onResetDefaults={() => applyPreferences(resolveEpubPreferences(undefined))}
        onSaveGlobal={() => void onUpdateGlobalSettings({ epub: prefsRef.current })}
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
        format="epub"
        currentLabel={positionLabel}
        currentPercent={percent}
        canHighlight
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
        onDeleteHighlight={handleDeleteHighlight}
        onAddAnnotation={handleAddAnnotation}
        onUpdateAnnotation={handleUpdateAnnotation}
        onDeleteAnnotation={handleDeleteAnnotation}
      />
    </div>
  );
}

