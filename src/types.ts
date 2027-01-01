export type BookFormat = 'pdf' | 'epub' | 'cbz' | 'cbr';

export type EpubTheme = 'claro' | 'papel' | 'sepia' | 'cinza' | 'escuro' | 'personalizado';
export type EpubFont = 'serif' | 'sans';
export type EpubFontFamily = 'original' | 'serif' | 'sans' | 'mono' | 'georgia' | 'arial';
export type EpubTextAlign = 'original' | 'left' | 'justify' | 'center';
export type EpubLayout = 'paginated' | 'scroll';
export type EpubSpread = 'single' | 'double';

export interface PdfPreferences {
  /** Multiplicador de zoom sobre o modo de ajuste (1 = 100%). */
  zoom: number;
  fitMode: 'width' | 'page' | 'height' | 'custom';
  /** Página individual (paginação horizontal) ou rolagem vertical contínua. */
  layout?: 'single' | 'vertical';
  /** Margem ao redor das páginas, em px. */
  margin?: number;
  /** Espaçamento entre páginas no modo vertical, em px. */
  pageGap?: number;
  /** Largura máxima da página no modo vertical (0 = sem limite). */
  maxWidth?: number;
  /** Duas páginas lado a lado na paginação horizontal (apenas em telas largas). */
  spread?: 'single' | 'double';
  /** Rotação de exibição em graus. */
  rotation?: 0 | 90 | 180 | 270;
  /** Filtro de cor opcional, aplicado somente à exibição. */
  colorFilter?: 'none' | 'sepia' | 'gray' | 'night';
  /** Modo texto experimental: reorganiza o texto extraído da camada de texto do PDF. */
  textMode?: boolean;
  /** Animações e transições de interface. */
  animations?: boolean;
}

export interface EpubPreferences {
  /** Tamanho base da fonte em porcentagem (80–180). */
  fontSize: number;
  /** Altura de linha (1.2–2.2). */
  lineHeight: number;
  theme: EpubTheme;
  font: EpubFont;
  fontFamily?: EpubFontFamily;
  fontWeight?: 'normal' | 'bold';
  letterSpacing?: number;
  textAlign?: EpubTextAlign;
  paragraphIndent?: number;
  paragraphSpacing?: number;
  /** Mantém o estilo tipográfico original do arquivo EPUB. */
  preserveOriginal?: boolean;
  brightness?: number;
  reduceVisuals?: boolean;
  /** Margem lateral do texto, em px. */
  margin?: number;
  /** Largura máxima da coluna de texto, em px (0 = sem limite). */
  columnWidth?: number;
  layout?: EpubLayout;
  spread?: EpubSpread;
  customBackground?: string;
  customForeground?: string;
  customLink?: string;
  /** Animações e transições de interface. */
  animations?: boolean;
}

export interface ComicPreferences {
  zoom: number;
  mode: 'horizontal' | 'vertical';
  fit: 'contain' | 'width' | 'height' | 'original';
  /** Duas páginas lado a lado (apenas em telas largas). */
  spread?: 'single' | 'double';
  margin?: number;
  pageGap?: number;
  /** Animações e transições de interface. */
  animations?: boolean;
}

export interface GestureSettings {
  enabled: boolean;
  tapNavigation: boolean;
  swipeNavigation: boolean;
  doubleTapZoom: boolean;
  pinchZoom: boolean;
  tapCenterControls: boolean;
}

export interface GlobalReaderSettings {
  pdf: PdfPreferences;
  epub: EpubPreferences;
  comic: ComicPreferences;
  gestures: GestureSettings;
}

export interface BookPreferences {
  pdf?: PdfPreferences;
  epub?: EpubPreferences;
  comic?: ComicPreferences;
}

export interface BookProgress {
  /** Fração concluída entre 0 e 1. */
  percentage: number;
  /** Página atual (1-based) para PDF, CBZ e CBR. */
  currentPage?: number;
  /** Total de páginas (PDF) ou imagens (quadrinhos). */
  totalPages?: number;
  /** Posição EPUB (CFI). */
  cfi?: string;
  /** Localização EPUB aproximada (índice de locations). */
  location?: number;
  updatedAt?: number;
}

export interface BookMetadata {
  pageCount?: number;
  chapterCount?: number;
  language?: string;
  publisher?: string;
  description?: string;
}

export interface BookRecord {
  id: string;
  title: string;
  author?: string;
  format: BookFormat;
  fileName: string;
  mimeType: string;
  size: number;
  addedAt: number;
  lastOpenedAt?: number;
  hasCover: boolean;
  coverMimeType?: string;
  metadata: BookMetadata;
  progress: BookProgress;
  preferences: BookPreferences;
  favorite?: boolean;
}

export type HighlightColor = 'amarelo' | 'verde' | 'azul' | 'rosa' | 'roxo';

export const HIGHLIGHT_COLORS: Record<HighlightColor, { label: string; hex: string }> = {
  amarelo: { label: 'Amarelo', hex: '#f2cf4a' },
  verde: { label: 'Verde', hex: '#79c98b' },
  azul: { label: 'Azul', hex: '#6fb5e8' },
  rosa: { label: 'Rosa', hex: '#ec8fb1' },
  roxo: { label: 'Roxo', hex: '#b190e0' },
};

export interface BookmarkRecord {
  id: string;
  bookId: string;
  label: string;
  note?: string;
  createdAt: number;
  /** Página (1-based) em PDF/quadrinhos. */
  page?: number;
  /** Posição em EPUB (CFI). */
  cfi?: string;
  /** Percentual do livro no momento do marcador (0–1). */
  percentage: number;
  chapter?: string;
}

export interface HighlightRecord {
  id: string;
  bookId: string;
  /** CFI do trecho em EPUB. */
  cfi?: string;
  /** Página em PDF (modo texto experimental). */
  page?: number;
  text: string;
  color: HighlightColor;
  chapter?: string;
  createdAt: number;
  updatedAt: number;
}

export interface AnnotationRecord {
  id: string;
  bookId: string;
  highlightId: string;
  text: string;
  createdAt: number;
  updatedAt: number;
}

export interface ReadingSessionRecord {
  id: string;
  bookId: string;
  startedAt: number;
  endedAt: number;
  durationMs: number;
}

export interface CollectionRecord {
  id: string;
  name: string;
  bookIds: string[];
  createdAt: number;
  updatedAt: number;
}

export const DEFAULT_PDF_PREFERENCES: PdfPreferences = {
  zoom: 1,
  fitMode: 'width',
};

export const DEFAULT_EPUB_PREFERENCES: EpubPreferences = {
  fontSize: 100,
  lineHeight: 1.65,
  theme: 'papel',
  font: 'serif',
};

export const DEFAULT_COMIC_PREFERENCES: ComicPreferences = {
  zoom: 1,
  mode: 'horizontal',
  fit: 'contain',
};

export const DEFAULT_GESTURE_SETTINGS: GestureSettings = {
  enabled: true,
  tapNavigation: true,
  swipeNavigation: true,
  doubleTapZoom: true,
  pinchZoom: true,
  tapCenterControls: true,
};

export const FORMAT_LABELS: Record<BookFormat, string> = {
  pdf: 'PDF',
  epub: 'EPUB',
  cbz: 'CBZ',
  cbr: 'CBR',
};

export const FORMAT_ACCEPT: Record<BookFormat, string[]> = {
  pdf: ['application/pdf', '.pdf'],
  epub: ['application/epub+zip', '.epub'],
  cbz: ['application/vnd.comicbook+zip', 'application/x-cbz', '.cbz'],
  cbr: ['application/vnd.comicbook+rar', 'application/x-cbr', '.cbr'],
};

export const EPUB_THEMES: Record<
  EpubTheme,
  { label: string; background: string; foreground: string; muted: string; link: string; swatch: string }
> = {
  claro: {
    label: 'Claro',
    background: '#fffdf9',
    foreground: '#23201c',
    muted: '#6d655b',
    link: '#1f5a4a',
    swatch: '#fffdf9',
  },
  papel: {
    label: 'Papel',
    background: '#f5eedf',
    foreground: '#2e2820',
    muted: '#746858',
    link: '#1f5a4a',
    swatch: '#f5eedf',
  },
  sepia: {
    label: 'Sépia',
    background: '#ead9bd',
    foreground: '#42321f',
    muted: '#7c664a',
    link: '#6b3d1d',
    swatch: '#ead9bd',
  },
  cinza: {
    label: 'Cinza',
    background: '#dfe2e3',
    foreground: '#1f2426',
    muted: '#596266',
    link: '#245a52',
    swatch: '#dfe2e3',
  },
  escuro: {
    label: 'Escuro',
    background: '#151b19',
    foreground: '#e8e4da',
    muted: '#98a39e',
    link: '#82cdb4',
    swatch: '#151b19',
  },
  personalizado: {
    label: 'Personalizado',
    background: '#eef3ee',
    foreground: '#1c2a24',
    muted: '#5d6e66',
    link: '#1f5a4a',
    swatch: '#eef3ee',
  },
};

export type ToastTone = 'info' | 'success' | 'error';

export interface ToastMessage {
  id: string;
  message: string;
  tone: ToastTone;
  actionLabel?: string;
  onAction?: () => void;
  duration?: number;
}

export interface ImportQueueItem {
  id: string;
  fileName: string;
  size: number;
  status: 'pending' | 'processing' | 'done' | 'error';
  progress: number;
  stage?: string;
  error?: string;
  bookId?: string;
}
