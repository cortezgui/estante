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
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ListTree,
  Minus,
  Plus,
  RotateCcw,
  Type,
} from 'lucide-react';
import { Sheet } from '../../components/Sheet';
import { Spinner } from '../../components/Spinner';
import { normalizeEpubPreferences } from '../../lib/preferences';
import { clamp, formatPercent } from '../../lib/utils';
import {
  EPUB_THEMES,
  type BookProgress,
  type BookRecord,
  type EpubFont,
  type EpubPreferences,
  type EpubTheme,
} from '../../types';
import { describeError } from '../import/errors';
import { ReaderTopBar } from './ReaderTopBar';
import { useProgressSaver } from './useProgressSaver';

interface EpubReaderProps {
  book: BookRecord;
  blob: Blob;
  onExit: () => void;
}

interface FlatTocItem {
  href: string;
  label: string;
  depth: number;
  key: string;
}

const FONT_SIZES = { min: 80, max: 180, step: 5 };
const LINE_HEIGHTS: Array<{ value: number; label: string }> = [
  { value: 1.4, label: 'Compacto' },
  { value: 1.65, label: 'Padrão' },
  { value: 1.9, label: 'Confortável' },
  { value: 2.15, label: 'Amplo' },
];
const THEME_ORDER: EpubTheme[] = ['claro', 'papel', 'sepia', 'cinza', 'escuro'];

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

function buildEpubFontStack(font: EpubFont): string {
  if (font === 'sans') {
    return "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
  }
  return "Georgia, 'Iowan Old Style', 'Palatino Linotype', 'Book Antiqua', 'Times New Roman', serif";
}

/**
 * CSS injetado em cada documento do EPUB. Usa apenas recursos locais (fontes do
 * sistema) e `!important` para que a escolha de tema e tipografia do leitor
 * prevaleça sobre estilos problemáticos do livro.
 */
function buildEpubCss(prefs: EpubPreferences): string {
  const theme = EPUB_THEMES[prefs.theme] ?? EPUB_THEMES.papel;
  const fontStack = buildEpubFontStack(prefs.font);
  return `
    @namespace epub "http://www.idpf.org/2007/ops";
    html, body {
      background-color: ${theme.background} !important;
      color: ${theme.foreground} !important;
    }
    body {
      font-family: ${fontStack} !important;
      font-size: ${prefs.fontSize}% !important;
      line-height: ${prefs.lineHeight} !important;
      color: ${theme.foreground} !important;
      background-color: ${theme.background} !important;
      margin: 0 !important;
      padding: 22px 22px 30px 22px !important;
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
      font-family: inherit !important;
    }
    body p, body li, body blockquote, body dd, body dt, body td, body th, body figcaption, body div {
      line-height: ${prefs.lineHeight} !important;
    }
    body p, body li, body blockquote, body dd, body dt, body td, body th, body figcaption {
      font-size: 1em !important;
    }
    body a, body a * {
      color: ${theme.link} !important;
      text-decoration-color: ${theme.link} !important;
    }
    body h1, body h2, body h3, body h4, body h5, body h6 {
      line-height: 1.25 !important;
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
      background: ${theme.link}33;
    }
  `;
}

export function EpubReader({ book, blob, onExit }: EpubReaderProps) {
  const initialPrefs = useMemo(() => normalizeEpubPreferences(book.preferences.epub), [book.preferences.epub]);
  const initialCfi = useMemo(() => (book.progress.cfi ? book.progress.cfi : null), [book.progress.cfi]);
  const initialPercent = clamp(book.progress.percentage || 0, 0, 1);

  const [prefs, setPrefs] = useState<EpubPreferences>(initialPrefs);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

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
  const [spineLength, setSpineLength] = useState(0);
  const [sheet, setSheet] = useState<'toc' | 'appearance' | null>(null);
  const [resumeNotice, setResumeNotice] = useState<string | null>(
    initialCfi && initialPercent > 0.005 ? formatPercent(initialPercent) : null,
  );
  const [actionError, setActionError] = useState<string | null>(null);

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
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const ignoreClickUntilRef = useRef(0);
  const { schedule: scheduleSave } = useProgressSaver(book.id);

  const theme = EPUB_THEMES[prefs.theme] ?? EPUB_THEMES.papel;
  const currentChapter = useMemo(() => {
    if (!currentHref) return '';
    const match = toc.find((item) => hrefMatches(item.href, currentHref));
    if (match) return match.label;
    return '';
  }, [toc, currentHref]);
  const positionLabel =
    currentChapter || (spineLength > 0 ? `Seção ${Math.min(currentSection + 1, spineLength)} de ${spineLength}` : 'Livro');

  const persistProgress = useCallback(
    (next: BookProgress, delay = 350) => {
      scheduleSave({ progress: next }, delay);
    },
    [scheduleSave],
  );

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

        const spineItems = (epubBook.spine as unknown as { spineItems?: unknown[] })?.spineItems;
        const totalSections = Array.isArray(spineItems) ? spineItems.length : 0;
        setSpineLength(totalSections);

        if (!container) throw new Error('Área de leitura indisponível.');

        rendition = epubBook.renderTo(container, {
          width: '100%',
          height: '100%',
          flow: 'paginated',
          manager: 'default',
          spread: 'none',
          minSpreadWidth: 2000,
          allowScriptedContent: false,
          resizeOnOrientationChange: true,
        });
        renditionRef.current = rendition;

        // CSS do leitor em cada novo documento carregado pelo epub.js.
        rendition.hooks.content.register((contents: Contents) => {
          try {
            contents.addStylesheetCss(buildEpubCss(prefsRef.current), 'estante-reader');
          } catch {
            // O iframe continua em sandbox mesmo se o CSS falhar.
          }
        });

        rendition.on('relocated', (location: Location) => {
          if (cancelled || !location || !location.start) return;
          const cfi = location.start.cfi;
          if (!cfi) return;
          cfiRef.current = cfi;
          setCurrentHref(location.start.href || '');
          if (typeof location.start.index === 'number') setCurrentSection(location.start.index);
          const pct = computePercent(location, cfi);
          percentRef.current = pct;
          setPercent(pct);
          persistProgress({
            percentage: pct,
            cfi,
            ...(typeof location.start.location === 'number' && location.start.location >= 0
              ? { location: location.start.location }
              : {}),
            updatedAt: Date.now(),
          });
        });

        const handleClick = (event: MouseEvent) => {
          if (performance.now() < ignoreClickUntilRef.current) return;
          const target = event.target as Element | null;
          if (target && typeof target.closest === 'function' && target.closest('a, button, input, select, textarea, label')) {
            return;
          }
          const doc = target && target.nodeType === 1 ? target.ownerDocument : null;
          const win = doc?.defaultView ?? null;
          if (win) {
            const selection = win.getSelection?.();
            if (selection && !selection.isCollapsed && String(selection).trim().length > 0) return;
          }
          const width = win?.innerWidth || viewportRef.current?.clientWidth || 1;
          const x = event.clientX;
          if (x < width * 0.28) void turnPage('prev');
          else if (x > width * 0.72) void turnPage('next');
        };

        const handleTouchStart = (event: TouchEvent) => {
          const touch = event.changedTouches?.[0] ?? event.touches?.[0];
          if (!touch) return;
          touchStartRef.current = { x: touch.clientX, y: touch.clientY, time: performance.now() };
        };

        const handleTouchEnd = (event: TouchEvent) => {
          const start = touchStartRef.current;
          touchStartRef.current = null;
          const touch = event.changedTouches?.[0];
          if (!start || !touch) return;
          const dx = touch.clientX - start.x;
          const dy = touch.clientY - start.y;
          const elapsed = performance.now() - start.time;
          if (elapsed > 900 || Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
          ignoreClickUntilRef.current = performance.now() + 500;
          void turnPage(dx < 0 ? 'next' : 'prev');
        };

        rendition.on('click', handleClick as (...args: unknown[]) => void);
        rendition.on('touchstart', handleTouchStart as (...args: unknown[]) => void);
        rendition.on('touchend', handleTouchEnd as (...args: unknown[]) => void);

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
      anchorTimerRef.current = null;
      resizeTimerRef.current = null;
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
      if (Math.abs(width - lastWidth) < 2 && Math.abs(height - lastHeight) < 2) return;
      lastWidth = width;
      lastHeight = height;
      if (resizeTimerRef.current !== null) window.clearTimeout(resizeTimerRef.current);
      resizeTimerRef.current = window.setTimeout(() => {
        resizeTimerRef.current = null;
        const rendition = renditionRef.current;
        if (!rendition || !ready) return;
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
    return () => {
      observer.disconnect();
      if (resizeTimerRef.current !== null) {
        window.clearTimeout(resizeTimerRef.current);
        resizeTimerRef.current = null;
      }
    };
  }, [ready]);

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

  const applyPreferences = useCallback(
    (patch: Partial<EpubPreferences>) => {
      const next = normalizeEpubPreferences({ ...prefsRef.current, ...patch });
      prefsRef.current = next;
      setPrefs(next);
      scheduleSave({ preferences: { ...book.preferences, epub: next } }, 200);
      const rendition = renditionRef.current;
      if (!rendition) return;

      const turnAtChange = turnCounterRef.current;
      const anchor = cfiRef.current;
      const css = buildEpubCss(next);
      let contents: Contents[] = [];
      try {
        // Em tempo de execução getContents() retorna um array de Contents.
        const raw = rendition.getContents() as unknown;
        contents = Array.isArray(raw) ? (raw as Contents[]) : raw ? [raw as Contents] : [];
      } catch {
        contents = [];
      }
      for (const content of contents) {
        try {
          void content.addStylesheetCss(css, 'estante-reader');
          (content as unknown as { expand?: () => void }).expand?.();
        } catch {
          // Conteúdo pode ter sido descarregado enquanto o usuário ajusta.
        }
      }

      if (anchor) {
        if (anchorTimerRef.current !== null) window.clearTimeout(anchorTimerRef.current);
        anchorTimerRef.current = window.setTimeout(() => {
          anchorTimerRef.current = null;
          const active = renditionRef.current;
          if (!active || turnCounterRef.current !== turnAtChange) return;
          try {
            void active.display(anchor).catch(() => undefined);
          } catch {
            // Mantém a posição atual.
          }
        }, 180);
      }
    },
    [book.preferences, scheduleSave],
  );

  const goToTocItem = useCallback(
    (item: FlatTocItem) => {
      const rendition = renditionRef.current;
      setSheet(null);
      if (!rendition) return;
      turnCounterRef.current += 1;
      try {
        void rendition.display(item.href).catch(() => {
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
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ready, sheet, turnPage]);

  const changeFontSize = (delta: number) => {
    applyPreferences({ fontSize: clamp(prefsRef.current.fontSize + delta, FONT_SIZES.min, FONT_SIZES.max) });
  };

  return (
    <div
      className="reader-shell epub-reader"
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
              className="reader-icon-btn reader-text-btn"
              onClick={() => setSheet('appearance')}
              disabled={!ready}
              aria-label="Aparência do texto"
              title="Aparência do texto"
              data-testid="epub-appearance-button"
            >
              <Type size={20} aria-hidden="true" />
              <span>Aa</span>
            </button>
          </>
        }
      />

      <main className="reader-main epub-main">
        <div className="epub-viewport" ref={viewportRef}>
          <div className={`epub-stage ${ready ? 'is-ready' : ''}`} ref={stageRef} data-testid="epub-stage" />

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
        </div>
      </main>

      {ready ? (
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
            <ArrowLeft size={20} aria-hidden="true" />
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

      <Sheet
        open={sheet === 'appearance'}
        onClose={() => setSheet(null)}
        labelledBy="appearance-title"
        className="appearance-sheet"
      >
        <div className="sheet-header">
          <div>
            <span className="eyebrow">Leitura</span>
            <h2 id="appearance-title">Aparência do texto</h2>
          </div>
          <button type="button" className="icon-btn subtle" onClick={() => setSheet(null)} aria-label="Fechar aparência">
            <span aria-hidden="true">×</span>
          </button>
        </div>

        <div className="appearance-body">
          <div
            className="appearance-preview"
            style={{
              background: theme.background,
              color: theme.foreground,
            }}
            aria-hidden="true"
          >
            <p
              style={{
                fontFamily: buildEpubFontStack(prefs.font),
                fontSize: `${Math.round(16 * (prefs.fontSize / 100) * 10) / 10}px`,
                lineHeight: prefs.lineHeight,
              }}
            >
              Ler é voltar a si mesmo <span style={{ color: theme.muted }}>em silêncio</span>.
            </p>
          </div>

          <div className="appearance-group">
            <div className="appearance-label-row">
              <span className="appearance-label">Tamanho do texto</span>
              <span className="appearance-value">{prefs.fontSize}%</span>
            </div>
            <div className="font-size-row">
              <button
                type="button"
                className="round-btn"
                onClick={() => changeFontSize(-FONT_SIZES.step)}
                disabled={prefs.fontSize <= FONT_SIZES.min}
                aria-label="Diminuir tamanho do texto"
              >
                <Minus size={18} aria-hidden="true" />
              </button>
              <input
                type="range"
                min={FONT_SIZES.min}
                max={FONT_SIZES.max}
                step={FONT_SIZES.step}
                value={prefs.fontSize}
                onChange={(event) => applyPreferences({ fontSize: Number(event.target.value) })}
                aria-label="Tamanho do texto"
                data-testid="epub-font-size"
              />
              <button
                type="button"
                className="round-btn"
                onClick={() => changeFontSize(FONT_SIZES.step)}
                disabled={prefs.fontSize >= FONT_SIZES.max}
                aria-label="Aumentar tamanho do texto"
              >
                <Plus size={18} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="appearance-group">
            <span className="appearance-label">Espaçamento entre linhas</span>
            <div className="chip-group" role="group" aria-label="Espaçamento entre linhas">
              {LINE_HEIGHTS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`option-chip ${Math.abs(prefs.lineHeight - option.value) < 0.03 ? 'is-active' : ''}`}
                  onClick={() => applyPreferences({ lineHeight: option.value })}
                  aria-pressed={Math.abs(prefs.lineHeight - option.value) < 0.03}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <div className="appearance-group">
            <span className="appearance-label">Fonte</span>
            <div className="segmented-control" role="group" aria-label="Tipo de fonte">
              <button
                type="button"
                className={prefs.font === 'serif' ? 'is-active' : ''}
                onClick={() => applyPreferences({ font: 'serif' })}
                aria-pressed={prefs.font === 'serif'}
                style={{ fontFamily: buildEpubFontStack('serif') }}
              >
                Serifada
              </button>
              <button
                type="button"
                className={prefs.font === 'sans' ? 'is-active' : ''}
                onClick={() => applyPreferences({ font: 'sans' })}
                aria-pressed={prefs.font === 'sans'}
                style={{ fontFamily: buildEpubFontStack('sans') }}
              >
                Sem serifa
              </button>
            </div>
          </div>

          <div className="appearance-group">
            <span className="appearance-label">Cor de fundo</span>
            <div className="theme-swatches" role="group" aria-label="Tema de leitura">
              {THEME_ORDER.map((key) => {
                const item = EPUB_THEMES[key];
                const active = prefs.theme === key;
                return (
                  <button
                    key={key}
                    type="button"
                    className={`theme-swatch ${active ? 'is-active' : ''}`}
                    onClick={() => applyPreferences({ theme: key })}
                    aria-pressed={active}
                    aria-label={`Tema ${item.label}`}
                    data-testid={`epub-theme-${key}`}
                  >
                    <span
                      className="theme-swatch-circle"
                      style={{ background: item.background, color: item.foreground, borderColor: item.link }}
                    >
                      Aa
                    </span>
                    <span className="theme-swatch-label">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </Sheet>
    </div>
  );
}
