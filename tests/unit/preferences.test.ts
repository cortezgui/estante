import { describe, expect, it } from 'vitest';
import {
  normalizeComicPreferences,
  normalizeEpubPreferences,
  normalizePdfPreferences,
  normalizePreferences,
} from '../../src/lib/preferences';
import {
  DEFAULT_COMIC_PREFERENCES,
  DEFAULT_EPUB_PREFERENCES,
  DEFAULT_PDF_PREFERENCES,
} from '../../src/types';

describe('normalização de preferências por livro', () => {
  it('usa padrões quando a entrada é ausente ou inválida', () => {
    for (const input of [undefined, null, 'x', 42, []]) {
      expect(normalizePdfPreferences(input)).toEqual(DEFAULT_PDF_PREFERENCES);
      expect(normalizeEpubPreferences(input)).toEqual(DEFAULT_EPUB_PREFERENCES);
      expect(normalizeComicPreferences(input)).toEqual(DEFAULT_COMIC_PREFERENCES);
    }
  });

  it('limita zoom, fonte e altura de linha aos intervalos permitidos', () => {
    expect(normalizePdfPreferences({ zoom: 99, fitMode: 'page' })).toEqual({ zoom: 3, fitMode: 'page' });
    expect(normalizePdfPreferences({ zoom: 0.1, fitMode: 'qualquer' })).toEqual({
      zoom: 1,
      fitMode: DEFAULT_PDF_PREFERENCES.fitMode,
    });
    expect(normalizePdfPreferences({ zoom: Number.NaN })).toEqual(DEFAULT_PDF_PREFERENCES);

    expect(normalizeComicPreferences({ zoom: 1.5, mode: 'vertical', fit: 'width' })).toEqual({
      zoom: 1.5,
      mode: 'vertical',
      fit: 'width',
    });
    expect(normalizeComicPreferences({ zoom: 50, mode: 'outro', fit: 'outro' })).toEqual({
      zoom: 3,
      mode: DEFAULT_COMIC_PREFERENCES.mode,
      fit: DEFAULT_COMIC_PREFERENCES.fit,
    });

    expect(normalizeEpubPreferences({ fontSize: 500, lineHeight: 9 })).toMatchObject({
      fontSize: 180,
      lineHeight: 2.2,
    });
    expect(normalizeEpubPreferences({ fontSize: 10, lineHeight: 0.1 })).toMatchObject({
      fontSize: 80,
      lineHeight: 1.2,
    });
    expect(normalizeEpubPreferences({ fontSize: 117.6 })).toMatchObject({ fontSize: 118 });
  });

  it('aceita apenas temas e fontes conhecidos', () => {
    expect(normalizeEpubPreferences({ theme: 'escuro', font: 'sans' })).toMatchObject({
      theme: 'escuro',
      font: 'sans',
    });
    expect(normalizeEpubPreferences({ theme: 'toString', font: 'comic' })).toMatchObject({
      theme: DEFAULT_EPUB_PREFERENCES.theme,
      font: DEFAULT_EPUB_PREFERENCES.font,
    });
  });

  it('normaliza apenas os leitores presentes no registro', () => {
    expect(normalizePreferences({ pdf: { zoom: 2 } })).toEqual({
      pdf: { zoom: 2, fitMode: DEFAULT_PDF_PREFERENCES.fitMode },
    });
    expect(normalizePreferences({ epub: 'quebrado', comic: { mode: 'vertical' } })).toEqual({
      epub: DEFAULT_EPUB_PREFERENCES,
      comic: { ...DEFAULT_COMIC_PREFERENCES, mode: 'vertical' },
    });
    expect(normalizePreferences(null)).toEqual({});
  });
});
