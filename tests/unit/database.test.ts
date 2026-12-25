import { describe, expect, it } from 'vitest';
import {
  clearLibrary,
  deleteBook,
  getBook,
  getCoverBlob,
  getFileBlob,
  listBooks,
  resetBookProgress,
  saveBook,
  updateBook,
} from '../../src/db/database';
import type { BookRecord } from '../../src/types';

function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
  return {
    id: 'livro-1',
    title: 'Livro de Teste',
    format: 'pdf',
    fileName: 'livro.pdf',
    mimeType: 'application/pdf',
    size: 4,
    addedAt: 1_700_000_000_000,
    hasCover: true,
    coverMimeType: 'image/jpeg',
    metadata: { pageCount: 3 },
    progress: { percentage: 0 },
    preferences: {},
    ...overrides,
  };
}

const bytes = (...values: number[]) => new Uint8Array(values).buffer;

async function readBlob(blob: Blob | undefined): Promise<Uint8Array> {
  expect(blob).toBeInstanceOf(Blob);
  return new Uint8Array(await blob!.arrayBuffer());
}

describe('camada IndexedDB', () => {
  it('salva e recupera arquivo e capa como ArrayBuffer sem alterar os bytes', async () => {
    const book = makeBook();
    const file = bytes(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37);
    const cover = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });

    await saveBook(book, file, cover);

    expect(await getBook(book.id)).toEqual(book);
    const fileBlob = await getFileBlob(book.id);
    expect(fileBlob?.type).toBe('application/pdf');
    expect(fileBlob?.size).toBe(8);
    expect(Array.from(await readBlob(fileBlob))).toEqual([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    const coverBlob = await getCoverBlob(book.id);
    expect(coverBlob?.type).toBe('image/jpeg');
    expect(Array.from(await readBlob(coverBlob))).toEqual([0xff, 0xd8, 0xff, 0xd9]);
  });

  it('aceita Blob no lugar de ArrayBuffer (caminho usado pela restauração)', async () => {
    const book = makeBook({ id: 'via-blob', hasCover: false, coverMimeType: undefined });
    const file = new Blob([new Uint8Array([1, 2, 3, 4, 5])], { type: 'application/pdf' });
    await saveBook(book, file, null);
    expect(Array.from(await readBlob(await getFileBlob('via-blob')))).toEqual([1, 2, 3, 4, 5]);
    expect(await getCoverBlob('via-blob')).toBeUndefined();
  });

  it('remove a capa antiga quando o livro é salvo novamente sem capa', async () => {
    const book = makeBook({ id: 'sem-capa' });
    await saveBook(book, bytes(1, 2, 3), new Blob([new Uint8Array([9, 9])], { type: 'image/jpeg' }));
    expect(await getCoverBlob('sem-capa')).toBeInstanceOf(Blob);

    await saveBook({ ...book, hasCover: false, coverMimeType: undefined }, bytes(4, 5, 6), null);
    expect(await getCoverBlob('sem-capa')).toBeUndefined();
    expect(Array.from(await readBlob(await getFileBlob('sem-capa')))).toEqual([4, 5, 6]);
  });

  it('lista livros do mais recente para o mais antigo', async () => {
    await saveBook(makeBook({ id: 'antigo', addedAt: 100 }), bytes(1));
    await saveBook(makeBook({ id: 'novo', addedAt: 300 }), bytes(2));
    await saveBook(makeBook({ id: 'meio', addedAt: 200 }), bytes(3));
    expect((await listBooks()).map((book) => book.id)).toEqual(['novo', 'meio', 'antigo']);
  });

  it('atualiza progresso, preferências e mantém o maior lastOpenedAt', async () => {
    const book = makeBook({ id: 'progresso' });
    await saveBook(book, bytes(1), null);

    const first = await updateBook('progresso', {
      progress: { percentage: 0.5, currentPage: 4, totalPages: 8, updatedAt: 1 },
      preferences: { pdf: { zoom: 1.5, fitMode: 'page' } },
      lastOpenedAt: 5000,
    });
    expect(first?.progress.currentPage).toBe(4);
    expect(first?.preferences.pdf).toEqual({ zoom: 1.5, fitMode: 'page' });
    expect(first?.lastOpenedAt).toBe(5000);

    // Um valor menor de lastOpenedAt não pode "voltar no tempo".
    const second = await updateBook('progresso', { lastOpenedAt: 3000, title: 'Novo título' });
    expect(second?.lastOpenedAt).toBe(5000);
    expect(second?.title).toBe('Novo título');
    expect(second?.progress.currentPage).toBe(4);
    expect((await getBook('progresso'))?.title).toBe('Novo título');
  });

  it('retorna undefined ao atualizar um livro inexistente', async () => {
    expect(await updateBook('nao-existe', { lastOpenedAt: 1 })).toBeUndefined();
    expect(await resetBookProgress('nao-existe')).toBeUndefined();
  });

  it('reinicia o progresso mantendo arquivo e registro', async () => {
    const book = makeBook({ id: 'reiniciar', progress: { percentage: 0.75, currentPage: 6, totalPages: 8 } });
    await saveBook(book, bytes(7, 8), null);
    const reset = await resetBookProgress('reiniciar');
    expect(reset?.progress).toEqual({ percentage: 0 });
    expect(reset?.id).toBe('reiniciar');
    expect(Array.from(await readBlob(await getFileBlob('reiniciar')))).toEqual([7, 8]);
  });

  it('exclui livro, arquivo e capa juntos', async () => {
    await saveBook(makeBook({ id: 'apagar' }), bytes(1, 2), new Blob([new Uint8Array([3])], { type: 'image/jpeg' }));
    await saveBook(makeBook({ id: 'manter' }), bytes(4), null);
    await deleteBook('apagar');
    expect(await getBook('apagar')).toBeUndefined();
    expect(await getFileBlob('apagar')).toBeUndefined();
    expect(await getCoverBlob('apagar')).toBeUndefined();
    expect(await getBook('manter')).toBeDefined();
  });

  it('limpa toda a biblioteca', async () => {
    await saveBook(makeBook({ id: 'a' }), bytes(1), new Blob([new Uint8Array([1])], { type: 'image/jpeg' }));
    await saveBook(makeBook({ id: 'b' }), bytes(2), new Blob([new Uint8Array([2])], { type: 'image/jpeg' }));
    await clearLibrary();
    expect(await listBooks()).toEqual([]);
    expect(await getFileBlob('a')).toBeUndefined();
    expect(await getCoverBlob('b')).toBeUndefined();
  });
});
