export type BookFormat = 'pdf' | 'epub' | 'cbz' | 'cbr';

export type EpubTheme = 'claro' | 'papel' | 'sepia' | 'cinza' | 'escuro';
export type EpubFont = 'serif' | 'sans';

export interface PdfPreferences {
  /** Multiplicador de zoom sobre o modo de ajuste (1 = 100%). */
  zoom: number;
  fitMode: 'width' | 'page';
}

export interface EpubPreferences {
  /** Tamanho base da fonte em porcentagem (80–180). */
  fontSize: number;
  /** Altura de linha (1.2–2.2). */
  lineHeight: number;
  theme: EpubTheme;
  font: EpubFont;
}

export interface ComicPreferences {
  zoom: number;
  mode: 'horizontal' | 'vertical';
  fit: 'contain' | 'width';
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
  cbr: ['application/vnd.comicbook-rar', 'application/x-cbr', '.cbr'],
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
