import { openDB } from 'idb';
import { describe, expect, it } from 'vitest';
import {
  addReadingSession,
  DB_NAME,
  deleteDatabaseForTests,
  deleteHighlight,
  getGlobalSettings,
  listAnnotations,
  listBookmarks,
  listCollections,
  listHighlights,
  listReadingSessions,
  saveAnnotation,
  saveBook,
  saveBookmark,
  saveCollection,
  saveGlobalSettings,
  saveHighlight,
  updateBook,
} from '../../src/db/database';
import {
  defaultGlobalSettings,
  normalizeComicPreferences,
  normalizeEpubPreferences,
  normalizeGlobalSettings,
  normalizePdfPreferences,
  resolveComicPreferences,
  resolveEpubPreferences,
  resolvePdfPreferences,
} from '../../src/lib/preferences';
import { computeReadingStats, estimateRemainingMs } from '../../src/features/reader/readingStats';
import type {
  AnnotationRecord,
  BookRecord,
  BookmarkRecord,
  CollectionRecord,
  HighlightRecord,
  ReadingSessionRecord,
} from '../../src/types';

function makeBook(id = 'livro-1'): BookRecord {
  return {
    id,
    title: 'Livro de Teste',
    format: 'pdf',
    fileName: 'livro.pdf',
    mimeType: 'application/pdf',
    size: 4,
    addedAt: 1_700_000_000_000,
    hasCover: false,
    metadata: { pageCount: 3 },
    progress: { percentage: 0 },
    preferences: {},
  };
}

const bookmark: BookmarkRecord = {
  id: 'marcador-1',
  bookId: 'livro-1',
  label: 'Capítulo 2',
  note: 'Rever esta parte',
  createdAt: 1_700_000_000_100,
  page: 2,
  percentage: 0.25,
};

const highlight: HighlightRecord = {
  id: 'destaque-1',
  bookId: 'livro-1',
  cfi: 'epubcfi(/6/4!/2/2,/1:0,/1:10)',
  text: 'Um trecho marcante do livro.',
  color: 'azul',
  createdAt: 1_700_000_000_200,
  updatedAt: 1_700_000_000_200,
};

const annotation: AnnotationRecord = {
  id: 'nota-1',
  bookId: 'livro-1',
  highlightId: 'destaque-1',
  text: 'Minha anotação sobre o trecho.',
  createdAt: 1_700_000_000_300,
  updatedAt: 1_700_000_000_300,
};

const session: ReadingSessionRecord = {
  id: 'sessao-1',
  bookId: 'livro-1',
  startedAt: 1_700_000_000_000,
  endedAt: 1_700_000_120_000,
  durationMs: 120_000,
};

const collection: CollectionRecord = {
  id: 'colecao-1',
  name: 'Favoritos do ano',
  bookIds: ['livro-1'],
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
};

describe('preferências avançadas do leitor', () => {
  it('normaliza extensões apenas quando presentes e preserva o formato legado', () => {
    expect(normalizePdfPreferences({ zoom: 2, fitMode: 'page' })).toEqual({ zoom: 2, fitMode: 'page' });
    expect(
      normalizePdfPreferences({
        zoom: 1.5,
        fitMode: 'custom',
        layout: 'vertical',
        margin: 24,
        pageGap: 12,
        maxWidth: 900,
        spread: 'double',
        rotation: 90,
        colorFilter: 'sepia',
        textMode: true,
        animations: false,
      }),
    ).toEqual({
      zoom: 1.5,
      fitMode: 'custom',
      layout: 'vertical',
      margin: 24,
      pageGap: 12,
      maxWidth: 900,
      spread: 'double',
      rotation: 90,
      colorFilter: 'sepia',
      textMode: true,
      animations: false,
    });
    expect(normalizePdfPreferences({ zoom: 1, fitMode: 'width', layout: 'invalido', spread: 'x', rotation: 45 })).toEqual({
      zoom: 1,
      fitMode: 'width',
    });
  });

  it('limita e valida campos tipográficos do EPUB', () => {
    const normalized = normalizeEpubPreferences({
      fontSize: 999,
      theme: 'personalizado',
      fontFamily: 'georgia',
      fontWeight: 'bold',
      letterSpacing: 5,
      textAlign: 'justify',
      paragraphIndent: 9,
      paragraphSpacing: 9,
      preserveOriginal: true,
      brightness: 0.1,
      reduceVisuals: true,
      margin: 200,
      columnWidth: 9999,
      layout: 'scroll',
      spread: 'double',
      customBackground: '#ABCDEF',
      customForeground: 'não-cor',
      customLink: '#123456',
    });
    expect(normalized).toMatchObject({
      fontSize: 180,
      theme: 'personalizado',
      fontFamily: 'georgia',
      fontWeight: 'bold',
      letterSpacing: 0.2,
      textAlign: 'justify',
      paragraphIndent: 4,
      paragraphSpacing: 3,
      preserveOriginal: true,
      brightness: 0.35,
      reduceVisuals: true,
      margin: 72,
      columnWidth: 1400,
      layout: 'scroll',
      spread: 'double',
      customBackground: '#abcdef',
      customForeground: '#1c2a24',
      customLink: '#123456',
    });
  });

  it('resolve preferências completas com padrões e mantém campos legados do EPUB', () => {
    const pdf = resolvePdfPreferences({ zoom: 1.25, fitMode: 'width' });
    expect(pdf).toMatchObject({
      zoom: 1.25,
      fitMode: 'width',
      layout: 'single',
      margin: 12,
      pageGap: 16,
      maxWidth: 0,
      spread: 'single',
      rotation: 0,
      colorFilter: 'none',
      textMode: false,
      animations: true,
    });

    const epubLegacy = resolveEpubPreferences({ fontSize: 120, font: 'sans' });
    expect(epubLegacy.fontFamily).toBe('sans');
    expect(epubLegacy).toMatchObject({
      fontSize: 120,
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
      animations: true,
    });

    const comic = resolveComicPreferences({ zoom: 2, mode: 'vertical' });
    expect(comic).toMatchObject({
      zoom: 2,
      mode: 'vertical',
      fit: 'contain',
      spread: 'single',
      margin: 12,
      pageGap: 10,
      animations: true,
    });
  });

  it('normaliza configurações globais completas sem perder padrões', () => {
    const defaults = defaultGlobalSettings();
    const merged = normalizeGlobalSettings({
      pdf: { zoom: 2, fitMode: 'page', layout: 'vertical' },
      epub: { theme: 'escuro', fontFamily: 'mono' },
      comic: { spread: 'double' },
      gestures: { enabled: false, tapNavigation: false, valorInvalido: 'x' },
    });
    expect(merged.pdf).toMatchObject({ ...defaults.pdf, zoom: 2, fitMode: 'page', layout: 'vertical' });
    expect(merged.epub).toMatchObject({ ...defaults.epub, theme: 'escuro', fontFamily: 'mono' });
    expect(merged.comic).toMatchObject({ ...defaults.comic, spread: 'double' });
    expect(merged.gestures).toMatchObject({ ...defaults.gestures, enabled: false, tapNavigation: false });
    expect(normalizeGlobalSettings('lixo')).toEqual(defaults);
    expect(normalizeComicPreferences({ zoom: 2, mode: 'vertical', spread: 'double', margin: 20, pageGap: 4 })).toEqual({
      zoom: 2,
      mode: 'vertical',
      fit: 'contain',
      spread: 'double',
      margin: 20,
      pageGap: 4,
    });
  });
});

describe('estatísticas de leitura', () => {
  it('soma apenas durações válidas, conta sessões e encontra a última leitura', () => {
    const stats = computeReadingStats([
      { ...session, id: 'a', durationMs: 60_000, startedAt: 100, endedAt: 200 },
      { ...session, id: 'b', durationMs: 120_000, startedAt: 300, endedAt: 500 },
      { ...session, id: 'c', durationMs: -5, startedAt: 50, endedAt: 60 },
    ]);
    expect(stats.totalMs).toBe(180_000);
    expect(stats.sessionCount).toBe(3);
    expect(stats.lastSessionAt).toBe(500);
    expect(stats.averageSessionMs).toBe(60_000);
    expect(stats.sessions.map((item) => item.id)).toEqual(['b', 'a', 'c']);
  });

  it('só estima tempo restante com progresso e tempo suficientes', () => {
    expect(estimateRemainingMs(0.5, 60_000)).toBe(60_000);
    expect(estimateRemainingMs(0.25, 120_000)).toBe(360_000);
    expect(estimateRemainingMs(1, 10_000)).toBe(0);
    expect(estimateRemainingMs(0.01, 600_000)).toBeNull();
    expect(estimateRemainingMs(0.5, 5_000)).toBeNull();
    expect(estimateRemainingMs(Number.NaN, 60_000)).toBeNull();
    // Leituras longas são arredondadas para o minuto mais próximo.
    expect(estimateRemainingMs(0.05, 240_000)).toBe(4_560_000);
  });
});

describe('dados de leitura no IndexedDB (v2)', () => {
  it('salva, lista e remove marcadores, destaques, anotações, sessões, coleções e configurações', async () => {
    await saveBook(makeBook(), new Uint8Array([1, 2, 3, 4]).buffer);
    await saveBookmark({ ...bookmark, createdAt: 10 });
    await saveBookmark({ ...bookmark, id: 'marcador-2', label: 'Depois', createdAt: 20 });
    expect((await listBookmarks('livro-1')).map((item) => item.id)).toEqual(['marcador-2', 'marcador-1']);

    await saveHighlight(highlight);
    await saveAnnotation({ ...annotation, id: 'nota-outra', highlightId: 'outro-destaque' });
    await saveAnnotation(annotation);
    expect(await listHighlights('livro-1')).toHaveLength(1);
    expect(await listAnnotations('livro-1')).toHaveLength(2);

    // Excluir um destaque remove também as anotações vinculadas a ele.
    await deleteHighlight('destaque-1');
    expect(await listHighlights('livro-1')).toHaveLength(0);
    expect((await listAnnotations('livro-1')).map((item) => item.id)).toEqual(['nota-outra']);

    await addReadingSession(session);
    expect(await listReadingSessions('livro-1')).toHaveLength(1);

    await saveCollection(collection);
    expect(await listCollections()).toEqual([collection]);

    await saveGlobalSettings({ ...defaultGlobalSettings(), epub: { ...defaultGlobalSettings().epub, fontSize: 140 } });
    expect((await getGlobalSettings()).epub.fontSize).toBe(140);

    // Favoritar persiste no registro do livro.
    const updated = await updateBook('livro-1', { favorite: true });
    expect(updated?.favorite).toBe(true);
  });

  it('migra um banco v1 existente sem perder livros ou arquivos', async () => {
    await deleteDatabaseForTests();
    const legacy = await openDB(DB_NAME, 1, {
      upgrade(db) {
        const books = db.createObjectStore('books', { keyPath: 'id' });
        books.createIndex('by-added', 'addedAt');
        db.createObjectStore('files');
        db.createObjectStore('covers');
      },
    });
    await legacy.put('books', makeBook('legado'));
    await legacy.close();

    // A abertura normal do app dispara o upgrade e mantém o livro legado.
    const { listBooks } = await import('../../src/db/database');
    expect((await listBooks()).map((item) => item.id)).toEqual(['legado']);
    await saveBookmark({ ...bookmark, bookId: 'legado', id: 'marcador-legado' });
    expect(await listBookmarks('legado')).toHaveLength(1);
  });
});
