import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  addReadingSession,
  clearLibrary,
  getGlobalSettings,
  listAnnotations,
  listBookmarks,
  listCollections,
  listHighlights,
  listReadingSessions,
  saveBook,
  saveBookmark,
  saveCollection,
  saveGlobalSettings,
  saveHighlight,
  saveAnnotation,
} from '../../src/db/database';
import { buildFullBackup, restoreBackup } from '../../src/features/backup/backupService';
import { defaultGlobalSettings } from '../../src/lib/preferences';
import type { BookRecord } from '../../src/types';
import { fixtureBuffer } from './fixtures';

function makeBook(id: string): BookRecord {
  return {
    id,
    title: `Livro ${id}`,
    format: 'pdf',
    fileName: `livro-${id}.pdf`,
    mimeType: 'application/pdf',
    size: 7561,
    addedAt: 1_700_000_000_000,
    hasCover: false,
    metadata: { pageCount: 8 },
    progress: { percentage: 0.5, currentPage: 4, totalPages: 8 },
    preferences: {},
    favorite: true,
  };
}

async function seedReaderData(): Promise<void> {
  await saveBook(makeBook('pdf-1'), fixtureBuffer('pdf/estante-guia.pdf'));
  await saveBookmark({
    id: 'marcador-1',
    bookId: 'pdf-1',
    label: 'Capítulo 2',
    note: 'Rever',
    createdAt: 1_700_000_000_100,
    page: 2,
    percentage: 0.25,
  });
  await saveHighlight({
    id: 'destaque-1',
    bookId: 'pdf-1',
    page: 1,
    text: 'Trecho destacado no modo texto.',
    color: 'rosa',
    createdAt: 1_700_000_000_200,
    updatedAt: 1_700_000_000_200,
  });
  await saveAnnotation({
    id: 'nota-1',
    bookId: 'pdf-1',
    highlightId: 'destaque-1',
    text: 'Anotação vinculada ao destaque.',
    createdAt: 1_700_000_000_300,
    updatedAt: 1_700_000_000_300,
  });
  await addReadingSession({
    id: 'sessao-1',
    bookId: 'pdf-1',
    startedAt: 1_700_000_000_000,
    endedAt: 1_700_000_060_000,
    durationMs: 60_000,
  });
  await saveCollection({
    id: 'colecao-1',
    name: 'Estudos',
    bookIds: ['pdf-1', 'inexistente'],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  });
  await saveGlobalSettings({
    ...defaultGlobalSettings(),
    epub: { ...defaultGlobalSettings().epub, fontSize: 150, theme: 'escuro' },
  });
}

describe('backup completo com dados avançados de leitura', () => {
  it('exporta e restaura marcadores, destaques, anotações, sessões, coleções, favorito e configurações', async () => {
    await seedReaderData();
    const full = await buildFullBackup();
    const zip = await JSZip.loadAsync(await full.blob.arrayBuffer());
    const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
    expect(manifest.version).toBe(1);
    expect(manifest.books[0].favorite).toBe(true);
    expect(manifest.bookmarks).toHaveLength(1);
    expect(manifest.highlights).toHaveLength(1);
    expect(manifest.annotations).toHaveLength(1);
    expect(manifest.sessions).toHaveLength(1);
    expect(manifest.collections).toHaveLength(1);
    expect(manifest.collections[0].bookIds).toEqual(['pdf-1']);
    expect(manifest.settings.epub.fontSize).toBe(150);

    await clearLibrary();
    await saveGlobalSettings(defaultGlobalSettings());
    expect(await listBookmarks('pdf-1')).toHaveLength(0);

    const file = new File([await full.blob.arrayBuffer()], full.fileName);
    const summary = await restoreBackup(file, 'replace');
    expect(summary.restored).toBe(1);
    expect(summary.errors).toEqual([]);
    expect(await listBookmarks('pdf-1')).toHaveLength(1);
    expect(await listHighlights('pdf-1')).toHaveLength(1);
    expect(await listAnnotations('pdf-1')).toHaveLength(1);
    expect(await listReadingSessions('pdf-1')).toHaveLength(1);
    expect(await listCollections()).toMatchObject([{ id: 'colecao-1', name: 'Estudos', bookIds: ['pdf-1'] }]);
    const settings = await getGlobalSettings();
    expect(settings.epub.fontSize).toBe(150);
    expect(settings.epub.theme).toBe('escuro');
  });

  it('ignora registros inválidos no backup sem impedir a restauração e mescla coleções', async () => {
    await seedReaderData();
    const full = await buildFullBackup();
    const zip = await JSZip.loadAsync(await full.blob.arrayBuffer());
    const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
    manifest.bookmarks.push({ id: 'ruim', bookId: 'pdf-1', label: 'Sem posição' });
    manifest.highlights.push({ id: 'h-ruim', bookId: 'pdf-1', text: 'sem cfi', page: 1, color: 'inexistente' });
    manifest.annotations.push({ id: 'n-ruim', bookId: 'pdf-1', highlightId: 'nao-existe', text: 'órfã' });
    manifest.collections.push({ id: 'colecao-2', name: 'Outra', bookIds: ['pdf-1'] });
    zip.file('manifest.json', JSON.stringify(manifest));
    const file = new File([await zip.generateAsync({ type: 'arraybuffer' })], 'backup.zip');

    // Mantém a biblioteca atual (merge) e acrescenta uma coleção existente para mesclar.
    await saveCollection({
      id: 'colecao-1',
      name: 'Estudos',
      bookIds: ['outro-livro'],
      createdAt: 1,
      updatedAt: 1,
    });
    const summary = await restoreBackup(file, 'merge');
    expect(summary.skipped).toBe(1);
    expect(await listBookmarks('pdf-1')).toHaveLength(1);
    const highlights = await listHighlights('pdf-1');
    expect(highlights).toHaveLength(2);
    // Cor inválida cai no padrão seguro e a anotação órfã é descartada.
    expect(highlights.find((item) => item.id === 'h-ruim')?.color).toBe('amarelo');
    expect(highlights.find((item) => item.id === 'destaque-1')?.color).toBe('rosa');
    expect((await listAnnotations('pdf-1')).map((item) => item.id)).toEqual(['nota-1']);
    const collections = await listCollections();
    expect(collections.map((item) => item.name).sort()).toEqual(['Estudos', 'Outra']);
    expect(collections.find((item) => item.id === 'colecao-1')?.bookIds.sort()).toEqual(['outro-livro', 'pdf-1']);
  });
});
