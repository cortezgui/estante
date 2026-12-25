import {
  DEFAULT_COMIC_PREFERENCES,
  DEFAULT_EPUB_PREFERENCES,
  DEFAULT_PDF_PREFERENCES,
  EPUB_THEMES,
  type BookPreferences,
  type ComicPreferences,
  type EpubFont,
  type EpubPreferences,
  type EpubTheme,
  type PdfPreferences,
} from '../types';
import { clamp } from './utils';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function normalizePdfPreferences(input: unknown): PdfPreferences {
  const value = isRecord(input) ? input : {};
  const zoom = typeof value.zoom === 'number' && Number.isFinite(value.zoom) ? clamp(value.zoom, 1, 3) : 1;
  const fitMode = value.fitMode === 'page' || value.fitMode === 'width' ? value.fitMode : DEFAULT_PDF_PREFERENCES.fitMode;
  return { zoom, fitMode };
}

export function normalizeEpubPreferences(input: unknown): EpubPreferences {
  const value = isRecord(input) ? input : {};
  const fontSize =
    typeof value.fontSize === 'number' && Number.isFinite(value.fontSize)
      ? clamp(Math.round(value.fontSize), 80, 180)
      : DEFAULT_EPUB_PREFERENCES.fontSize;
  const lineHeight =
    typeof value.lineHeight === 'number' && Number.isFinite(value.lineHeight)
      ? clamp(value.lineHeight, 1.2, 2.2)
      : DEFAULT_EPUB_PREFERENCES.lineHeight;
  const theme: EpubTheme =
    typeof value.theme === 'string' && Object.prototype.hasOwnProperty.call(EPUB_THEMES, value.theme)
      ? (value.theme as EpubTheme)
      : DEFAULT_EPUB_PREFERENCES.theme;
  const font: EpubFont = value.font === 'sans' || value.font === 'serif' ? value.font : DEFAULT_EPUB_PREFERENCES.font;
  return { fontSize, lineHeight, theme, font };
}

export function normalizeComicPreferences(input: unknown): ComicPreferences {
  const value = isRecord(input) ? input : {};
  const zoom = typeof value.zoom === 'number' && Number.isFinite(value.zoom) ? clamp(value.zoom, 1, 3) : 1;
  const mode = value.mode === 'vertical' || value.mode === 'horizontal' ? value.mode : DEFAULT_COMIC_PREFERENCES.mode;
  const fit = value.fit === 'width' || value.fit === 'contain' ? value.fit : DEFAULT_COMIC_PREFERENCES.fit;
  return { zoom, mode, fit };
}

export function normalizePreferences(input: unknown): BookPreferences {
  if (!isRecord(input)) return {};
  const result: BookPreferences = {};
  if (input.pdf !== undefined) result.pdf = normalizePdfPreferences(input.pdf);
  if (input.epub !== undefined) result.epub = normalizeEpubPreferences(input.epub);
  if (input.comic !== undefined) result.comic = normalizeComicPreferences(input.comic);
  return result;
}
