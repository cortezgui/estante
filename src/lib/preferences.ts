import {
  DEFAULT_COMIC_PREFERENCES,
  DEFAULT_EPUB_PREFERENCES,
  DEFAULT_GESTURE_SETTINGS,
  DEFAULT_PDF_PREFERENCES,
  EPUB_THEMES,
  type BookPreferences,
  type ComicPreferences,
  type EpubFont,
  type EpubFontFamily,
  type EpubLayout,
  type EpubPreferences,
  type EpubSpread,
  type EpubTextAlign,
  type EpubTheme,
  type GestureSettings,
  type GlobalReaderSettings,
  type PdfPreferences,
} from '../types';
import { clamp } from './utils';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function hexColor(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : fallback;
}

function optionalNumber(
  value: unknown,
  min: number,
  max: number,
  integer = false,
): number | undefined {
  if (!finite(value)) return undefined;
  const clamped = clamp(value, min, max);
  return integer ? Math.round(clamped) : clamped;
}

/** Normaliza apenas os campos legados obrigatórios; extensões só entram quando presentes. */
export function normalizePdfPreferences(input: unknown): PdfPreferences {
  const value = isRecord(input) ? input : {};
  const zoom = finite(value.zoom) ? clamp(value.zoom, 1, 3) : 1;
  const fitMode =
    value.fitMode === 'page' || value.fitMode === 'width' || value.fitMode === 'height' || value.fitMode === 'custom'
      ? value.fitMode
      : DEFAULT_PDF_PREFERENCES.fitMode;
  const result: PdfPreferences = { zoom, fitMode };
  if (value.layout === 'single' || value.layout === 'vertical') result.layout = value.layout;
  const margin = optionalNumber(value.margin, 0, 72, true);
  if (margin !== undefined) result.margin = margin;
  const pageGap = optionalNumber(value.pageGap, 0, 96, true);
  if (pageGap !== undefined) result.pageGap = pageGap;
  const maxWidth = optionalNumber(value.maxWidth, 0, 2400, true);
  if (maxWidth !== undefined) result.maxWidth = maxWidth;
  if (value.spread === 'single' || value.spread === 'double') result.spread = value.spread;
  if (value.rotation === 0 || value.rotation === 90 || value.rotation === 180 || value.rotation === 270) {
    result.rotation = value.rotation;
  }
  if (
    value.colorFilter === 'none' ||
    value.colorFilter === 'sepia' ||
    value.colorFilter === 'gray' ||
    value.colorFilter === 'night'
  ) {
    result.colorFilter = value.colorFilter;
  }
  if (typeof value.textMode === 'boolean') result.textMode = value.textMode;
  if (typeof value.animations === 'boolean') result.animations = value.animations;
  return result;
}

export function normalizeEpubPreferences(input: unknown): EpubPreferences {
  const value = isRecord(input) ? input : {};
  const fontSize = finite(value.fontSize)
    ? clamp(Math.round(value.fontSize), 80, 180)
    : DEFAULT_EPUB_PREFERENCES.fontSize;
  const lineHeight = finite(value.lineHeight)
    ? clamp(value.lineHeight, 1.2, 2.2)
    : DEFAULT_EPUB_PREFERENCES.lineHeight;
  const theme: EpubTheme =
    typeof value.theme === 'string' && Object.prototype.hasOwnProperty.call(EPUB_THEMES, value.theme)
      ? (value.theme as EpubTheme)
      : DEFAULT_EPUB_PREFERENCES.theme;
  const font: EpubFont = value.font === 'sans' || value.font === 'serif' ? value.font : DEFAULT_EPUB_PREFERENCES.font;
  const result: EpubPreferences = { fontSize, lineHeight, theme, font };

  if (
    value.fontFamily === 'original' ||
    value.fontFamily === 'serif' ||
    value.fontFamily === 'sans' ||
    value.fontFamily === 'mono' ||
    value.fontFamily === 'georgia' ||
    value.fontFamily === 'arial'
  ) {
    result.fontFamily = value.fontFamily as EpubFontFamily;
  }
  if (value.fontWeight === 'normal' || value.fontWeight === 'bold') result.fontWeight = value.fontWeight;
  const letterSpacing = optionalNumber(value.letterSpacing, 0, 0.2);
  if (letterSpacing !== undefined) result.letterSpacing = letterSpacing;
  if (
    value.textAlign === 'original' ||
    value.textAlign === 'left' ||
    value.textAlign === 'justify' ||
    value.textAlign === 'center'
  ) {
    result.textAlign = value.textAlign as EpubTextAlign;
  }
  const paragraphIndent = optionalNumber(value.paragraphIndent, 0, 4);
  if (paragraphIndent !== undefined) result.paragraphIndent = paragraphIndent;
  const paragraphSpacing = optionalNumber(value.paragraphSpacing, 0, 3);
  if (paragraphSpacing !== undefined) result.paragraphSpacing = paragraphSpacing;
  if (typeof value.preserveOriginal === 'boolean') result.preserveOriginal = value.preserveOriginal;
  const brightness = optionalNumber(value.brightness, 0.35, 1);
  if (brightness !== undefined) result.brightness = brightness;
  if (typeof value.reduceVisuals === 'boolean') result.reduceVisuals = value.reduceVisuals;
  const margin = optionalNumber(value.margin, 0, 72, true);
  if (margin !== undefined) result.margin = margin;
  const columnWidth = optionalNumber(value.columnWidth, 0, 1400, true);
  if (columnWidth !== undefined) result.columnWidth = columnWidth;
  if (value.layout === 'paginated' || value.layout === 'scroll') result.layout = value.layout as EpubLayout;
  if (value.spread === 'single' || value.spread === 'double') result.spread = value.spread as EpubSpread;
  if (typeof value.customBackground === 'string') result.customBackground = hexColor(value.customBackground, '#eef3ee');
  if (typeof value.customForeground === 'string') result.customForeground = hexColor(value.customForeground, '#1c2a24');
  if (typeof value.customLink === 'string') result.customLink = hexColor(value.customLink, '#1f5a4a');
  if (typeof value.animations === 'boolean') result.animations = value.animations;
  return result;
}

export function normalizeComicPreferences(input: unknown): ComicPreferences {
  const value = isRecord(input) ? input : {};
  const zoom = finite(value.zoom) ? clamp(value.zoom, 1, 3) : 1;
  const mode = value.mode === 'vertical' || value.mode === 'horizontal' ? value.mode : DEFAULT_COMIC_PREFERENCES.mode;
  const fit =
    value.fit === 'width' || value.fit === 'contain' || value.fit === 'height' || value.fit === 'original'
      ? value.fit
      : DEFAULT_COMIC_PREFERENCES.fit;
  const result: ComicPreferences = { zoom, mode, fit };
  if (value.spread === 'single' || value.spread === 'double') result.spread = value.spread;
  const margin = optionalNumber(value.margin, 0, 72, true);
  if (margin !== undefined) result.margin = margin;
  const pageGap = optionalNumber(value.pageGap, 0, 96, true);
  if (pageGap !== undefined) result.pageGap = pageGap;
  if (typeof value.animations === 'boolean') result.animations = value.animations;
  return result;
}

export function normalizePreferences(input: unknown): BookPreferences {
  if (!isRecord(input)) return {};
  const result: BookPreferences = {};
  if (input.pdf !== undefined) result.pdf = normalizePdfPreferences(input.pdf);
  if (input.epub !== undefined) result.epub = normalizeEpubPreferences(input.epub);
  if (input.comic !== undefined) result.comic = normalizeComicPreferences(input.comic);
  return result;
}

export function normalizeGestureSettings(input: unknown): GestureSettings {
  const value = isRecord(input) ? input : {};
  const result: GestureSettings = { ...DEFAULT_GESTURE_SETTINGS };
  for (const key of Object.keys(DEFAULT_GESTURE_SETTINGS) as Array<keyof GestureSettings>) {
    if (typeof value[key] === 'boolean') result[key] = value[key] as boolean;
  }
  return result;
}

/** Preferências completas (com padrões das extensões) para uso pelos leitores. */
export function resolvePdfPreferences(input: unknown): Required<
  Pick<PdfPreferences, 'zoom' | 'fitMode' | 'layout' | 'margin' | 'pageGap' | 'maxWidth' | 'spread' | 'rotation' | 'colorFilter' | 'textMode' | 'animations'>
> {
  const base = normalizePdfPreferences(input);
  return {
    zoom: base.zoom,
    fitMode: base.fitMode,
    layout: base.layout ?? 'single',
    margin: base.margin ?? 12,
    pageGap: base.pageGap ?? 16,
    maxWidth: base.maxWidth ?? 0,
    spread: base.spread ?? 'single',
    rotation: base.rotation ?? 0,
    colorFilter: base.colorFilter ?? 'none',
    textMode: base.textMode ?? false,
    animations: base.animations ?? true,
  };
}

export function resolveEpubPreferences(input: unknown): Required<
  Pick<
    EpubPreferences,
    | 'fontSize'
    | 'lineHeight'
    | 'theme'
    | 'font'
    | 'fontFamily'
    | 'fontWeight'
    | 'letterSpacing'
    | 'textAlign'
    | 'paragraphIndent'
    | 'paragraphSpacing'
    | 'preserveOriginal'
    | 'brightness'
    | 'reduceVisuals'
    | 'margin'
    | 'columnWidth'
    | 'layout'
    | 'spread'
    | 'customBackground'
    | 'customForeground'
    | 'customLink'
    | 'animations'
  >
> {
  const base = normalizeEpubPreferences(input);
  // Mantém compatibilidade com o campo legado `font`.
  const legacyFamily: EpubFontFamily = base.font === 'sans' ? 'sans' : 'serif';
  return {
    fontSize: base.fontSize,
    lineHeight: base.lineHeight,
    theme: base.theme,
    font: base.font,
    fontFamily: base.fontFamily ?? legacyFamily,
    fontWeight: base.fontWeight ?? 'normal',
    letterSpacing: base.letterSpacing ?? 0,
    textAlign: base.textAlign ?? 'original',
    paragraphIndent: base.paragraphIndent ?? 0,
    paragraphSpacing: base.paragraphSpacing ?? 0,
    preserveOriginal: base.preserveOriginal ?? false,
    brightness: base.brightness ?? 1,
    reduceVisuals: base.reduceVisuals ?? false,
    margin: base.margin ?? 22,
    columnWidth: base.columnWidth ?? 0,
    layout: base.layout ?? 'paginated',
    spread: base.spread ?? 'single',
    customBackground: base.customBackground ?? '#eef3ee',
    customForeground: base.customForeground ?? '#1c2a24',
    customLink: base.customLink ?? '#1f5a4a',
    animations: base.animations ?? true,
  };
}

export function resolveComicPreferences(input: unknown): Required<
  Pick<ComicPreferences, 'zoom' | 'mode' | 'fit' | 'spread' | 'margin' | 'pageGap' | 'animations'>
> {
  const base = normalizeComicPreferences(input);
  return {
    zoom: base.zoom,
    mode: base.mode,
    fit: base.fit,
    spread: base.spread ?? 'single',
    margin: base.margin ?? 12,
    pageGap: base.pageGap ?? 10,
    animations: base.animations ?? true,
  };
}

export function defaultGlobalSettings(): GlobalReaderSettings {
  // Usa as preferências completas, mas mantém o formato dos campos legados.
  return {
    pdf: {
      ...DEFAULT_PDF_PREFERENCES,
      layout: 'single',
      margin: 12,
      pageGap: 16,
      maxWidth: 0,
      spread: 'single',
      rotation: 0,
      colorFilter: 'none',
      textMode: false,
      animations: true,
    },
    epub: {
      ...DEFAULT_EPUB_PREFERENCES,
      fontFamily: 'serif',
      fontWeight: 'normal',
      letterSpacing: 0,
      textAlign: 'original',
      paragraphIndent: 0,
      paragraphSpacing: 0,
      preserveOriginal: false,
      brightness: 1,
      reduceVisuals: false,
      margin: 22,
      columnWidth: 0,
      layout: 'paginated',
      spread: 'single',
      customBackground: '#eef3ee',
      customForeground: '#1c2a24',
      customLink: '#1f5a4a',
      animations: true,
    },
    comic: {
      ...DEFAULT_COMIC_PREFERENCES,
      spread: 'single',
      margin: 12,
      pageGap: 10,
      animations: true,
    },
    gestures: { ...DEFAULT_GESTURE_SETTINGS },
  };
}

export type ResolvedPdfPreferences = ReturnType<typeof resolvePdfPreferences>;
export type ResolvedEpubPreferences = ReturnType<typeof resolveEpubPreferences>;
export type ResolvedComicPreferences = ReturnType<typeof resolveComicPreferences>;

export function normalizeGlobalSettings(input: unknown): GlobalReaderSettings {
  const value = isRecord(input) ? input : {};
  const defaults = defaultGlobalSettings();
  return {
    pdf: { ...defaults.pdf, ...normalizePdfPreferences(value.pdf) },
    epub: { ...defaults.epub, ...normalizeEpubPreferences(value.epub) },
    comic: { ...defaults.comic, ...normalizeComicPreferences(value.comic) },
    gestures: normalizeGestureSettings(value.gestures),
  };
}
