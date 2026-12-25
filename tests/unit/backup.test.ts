import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  clearLibrary,
  getBook,
  getCoverBlob,
  getFileBlob,
  listBooks,
  saveBook,
} from '../../src/db/database';
import {
  BACKUP_VERSION,
  buildFullBackup,
  buildProgressBackup,
  inspectBackupFile,
  restoreBackup,
} from '../../src/features/backup/backupService';
import { ImportError } from '../../src/features/import/errors';
import type { BookRecord } from '../../src/types';
import { fixtureBuffer } from './fixtures';

const COVER_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);

function makeBook(id: string, overrides: Partial<BookRecord> = {}): BookRecord {
  const format = overrides.format ?? 'pdf';
  const ext = format;
  return {
    id,
    title: `Livro ${id}`,
    author: 'Autora Teste',
    format,
    fileName: `livro-${id}.${ext}`,
    mimeType: 'application/pdf',
    size: 100,
    addedAt: 1_700_000_000_000,
    hasCover: false,
    metadata: { pageCount: 8 },
    progress: { percentage: 0 },
    preferences: {},
    ...overrides,
  };
}

async function readAll(blob: Blob | undefined): Promise<number[]> {
  expect(blob).toBeInstanceOf(Blob);
  return Array.from(new Uint8Array(await blob!.arrayBuffer()));
}

async function seedLibrary(): Promise<{ pdf: BookRecord; cbz: BookRecord }> {
  const pdf = makeBook('pdf-1', {
    title: 'Guia em PDF',
    author: 'Projeto Estante',
    format: 'pdf',
    fileName: 'estante-guia.pdf',
    mimeType: 'application/pdf',
    size: 7561,
    addedAt: 1_700_000_100_000,
    lastOpenedAt: 1_700_000_500_000,
    hasCover: true,
    coverMimeType: 'image/jpeg',
    metadata: { pageCount: 8 },
    progress: { percentage: 0.5, currentPage: 4, totalPages: 8, updatedAt: 1_700_000_400_000 },
    preferences: { pdf: { zoom: 1.5, fitMode: 'page' } },
  });
  const cbz = makeBook('cbz-1', {
    title: 'Quadrinhos em CBZ',
    author: 'Equipe Estante',
    format: 'cbz',
    fileName: 'estante-quadrinhos.cbz',
    mimeType: 'application/vnd.comicbook+zip',
    size: 356_974,
    addedAt: 1_700_000_200_000,
    hasCover: false,
    metadata: { pageCount: 10, publisher: 'Editora Estante' },
    progress: { percentage: 0.2, currentPage: 2, totalPages: 10, updatedAt: 1_700_000_600_000 },
    preferences: { comic: { zoom: 1.25, mode: 'vertical', fit: 'width' } },
  });
  await saveBook(pdf, fixtureBuffer('pdf/estante-guia.pdf'), new Blob([COVER_BYTES], { type: 'image/jpeg' }));
  await saveBook(cbz, fixtureBuffer('cbz/estante-quadrinhos.cbz'), null);
  return { pdf, cbz };
}

async function backupFile(blob: Blob, name: string): Promise<File> {
  return new File([await blob.arrayBuffer()], name);
}

async function jsonFile(value: unknown, name = 'backup.json'): Promise<File> {
  return new File([JSON.stringify(value)], name, { type: 'application/json' });
}

async function zipFile(entries: Record<string, string | Uint8Array>, name = 'backup.zip'): Promise<File> {
  const zip = new JSZip();
  for (const [path, content] of Object.entries(entries)) zip.file(path, content);
  return new File([await zip.generateAsync({ type: 'arraybuffer' })], name);
}

async function expectImportError(promise: Promise<unknown>, pattern: RegExp): Promise<void> {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ImportError);
  expect((error as Error).message).toMatch(pattern);
}

describe('exportação de backups', () => {
  it('gera backup completo com manifesto, arquivos e capas', async () => {
    await seedLibrary();
    const result = await buildFullBackup();
    expect(result.fileName).toMatch(/^estante-backup-\d{4}-\d{2}-\d{2}\.zip$/);
    expect(result.bookCount).toBe(2);
    expect(result.missingFiles).toBe(0);

    const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
    expect(zip.file('manifest.json')).toBeTruthy();
    expect(zip.file('files/pdf-1.pdf')).toBeTruthy();
    expect(zip.file('files/cbz-1.cbz')).toBeTruthy();
    expect(zip.file('covers/pdf-1.jpg')).toBeTruthy();
    expect(zip.file('covers/cbz-1.jpg')).toBeNull();

    const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
    expect(manifest).toMatchObject({ app: 'estante', version: BACKUP_VERSION, kind: 'full' });
    expect(manifest.books).toHaveLength(2);
    const pdf = manifest.books.find((book: BookRecord) => book.id === 'pdf-1');
    expect(pdf.progress).toEqual({ percentage: 0.5, currentPage: 4, totalPages: 8, updatedAt: 1_700_000_400_000 });
    expect(pdf.preferences).toEqual({ pdf: { zoom: 1.5, fitMode: 'page' } });
    expect(pdf.hasCover).toBe(true);
    expect(pdf.coverMimeType).toBe('image/jpeg');
    const cbz = manifest.books.find((book: BookRecord) => book.id === 'cbz-1');
    expect(cbz.hasCover).toBe(false);
    expect(cbz.metadata.publisher).toBe('Editora Estante');

    // Os binários vão sem recompressão e idênticos aos originais.
    const storedPdf = await zip.file('files/pdf-1.pdf')!.async('uint8array');
    expect(Array.from(storedPdf)).toEqual(Array.from(new Uint8Array(fixtureBuffer('pdf/estante-guia.pdf'))));
    expect(Array.from(await zip.file('covers/pdf-1.jpg')!.async('uint8array'))).toEqual(Array.from(COVER_BYTES));

    // O backup não altera a biblioteca local.
    expect(await listBooks()).toHaveLength(2);
  });

  it('ignora livros cujo arquivo sumiu do armazenamento e informa a pendência', async () => {
    await seedLibrary();
    // Simula um registro órfão (sem arquivo) gravando apenas o registro na loja de livros.
    const { openDB } = await import('idb');
    const raw = await openDB('estante-db');
    await raw.put('books', makeBook('orfao', { title: 'Sem arquivo' }));
    raw.close();

    const result = await buildFullBackup();
    expect(result.bookCount).toBe(2);
    expect(result.missingFiles).toBe(1);
  });

  it('gera backup de progresso em JSON com os registros completos', async () => {
    await seedLibrary();
    const result = await buildProgressBackup();
    expect(result.fileName).toMatch(/^estante-progresso-\d{4}-\d{2}-\d{2}\.json$/);
    expect(result.blob.type).toBe('application/json');
    const parsed = JSON.parse(await result.blob.text());
    expect(parsed).toMatchObject({ app: 'estante', version: BACKUP_VERSION, kind: 'progress' });
    expect(parsed.books).toHaveLength(2);
    expect(parsed.books.map((book: BookRecord) => book.id).sort()).toEqual(['cbz-1', 'pdf-1']);
    expect(parsed.books.find((book: BookRecord) => book.id === 'pdf-1').progress.currentPage).toBe(4);
    expect(result.bookCount).toBe(2);
  });
});

describe('restauração de backup completo', () => {
  it('substitui a biblioteca no modo substituir, removendo livros que não estão no backup', async () => {
    const { pdf, cbz } = await seedLibrary();
    const backup = await buildFullBackup();
    const file = await backupFile(backup.blob, backup.fileName);

    await clearLibrary();
    await saveBook(makeBook('extra', { title: 'Fora do backup' }), new Blob([new Uint8Array([1, 2, 3])]), null);

    const progress: number[] = [];
    const summary = await restoreBackup(file, 'replace', (fraction) => progress.push(fraction));

    expect(summary).toMatchObject({ kind: 'full', mode: 'replace', restored: 2, skipped: 0, errors: [] });
    expect(progress.length).toBeGreaterThan(0);
    expect(progress[progress.length - 1]).toBe(1);

    const books = await listBooks();
    expect(books.map((book) => book.id).sort()).toEqual([cbz.id, pdf.id].sort());
    expect(await getBook('extra')).toBeUndefined();

    const restoredPdf = await getBook('pdf-1');
    expect(restoredPdf).toMatchObject({
      title: 'Guia em PDF',
      author: 'Projeto Estante',
      format: 'pdf',
      mimeType: 'application/pdf',
      size: 7561,
      hasCover: true,
      coverMimeType: 'image/jpeg',
      lastOpenedAt: 1_700_000_500_000,
      progress: { percentage: 0.5, currentPage: 4, totalPages: 8 },
      preferences: { pdf: { zoom: 1.5, fitMode: 'page' } },
    });
    expect(await readAll(await getCoverBlob('pdf-1'))).toEqual(Array.from(COVER_BYTES));
    expect(await readAll(await getFileBlob('pdf-1'))).toEqual(
      Array.from(new Uint8Array(fixtureBuffer('pdf/estante-guia.pdf'))),
    );

    const restoredCbz = await getBook('cbz-1');
    expect(restoredCbz).toMatchObject({
      format: 'cbz',
      hasCover: false,
      metadata: { pageCount: 10, publisher: 'Editora Estante' },
      preferences: { comic: { zoom: 1.25, mode: 'vertical', fit: 'width' } },
    });
    expect(await getCoverBlob('cbz-1')).toBeUndefined();
    expect(await readAll(await getFileBlob('cbz-1'))).toEqual(
      Array.from(new Uint8Array(fixtureBuffer('cbz/estante-quadrinhos.cbz'))),
    );
  });

  it('mescla sem sobrescrever livros existentes e adiciona apenas os ausentes', async () => {
    await seedLibrary();
    const backup = await buildFullBackup();
    const file = await backupFile(backup.blob, backup.fileName);

    // Altera o progresso local do PDF: no modo mesclar o registro existente é preservado.
    const current = (await getBook('pdf-1'))!;
    await saveBook({ ...current, progress: { percentage: 0.9, currentPage: 7 } }, fixtureBuffer('pdf/estante-guia.pdf'), null);

    const first = await restoreBackup(file, 'merge');
    expect(first).toMatchObject({ restored: 0, skipped: 2, errors: [] });
    expect((await getBook('pdf-1'))?.progress.currentPage).toBe(7);

    // Remove o CBZ e restaura novamente: só ele é adicionado.
    const { deleteBook } = await import('../../src/db/database');
    await deleteBook('cbz-1');
    const second = await restoreBackup(file, 'merge');
    expect(second).toMatchObject({ restored: 1, skipped: 1, errors: [] });
    expect(second.books.map((book) => book.id)).toEqual(['cbz-1']);
    expect((await getBook('pdf-1'))?.progress.currentPage).toBe(7);
    expect(await readAll(await getFileBlob('cbz-1'))).toEqual(
      Array.from(new Uint8Array(fixtureBuffer('cbz/estante-quadrinhos.cbz'))),
    );
  });

  it('volta a higienizar EPUBs vindos de um backup externo', async () => {
    const epub = makeBook('epub-x', {
      title: 'EPUB com Conteúdo Ativo',
      format: 'epub',
      fileName: 'unsafe.epub',
      mimeType: 'application/epub+zip',
      size: 0,
      metadata: { chapterCount: 2 },
    });
    const manifest = {
      app: 'estante',
      version: BACKUP_VERSION,
      kind: 'full',
      exportedAt: new Date().toISOString(),
      books: [{ ...epub, hasCover: true, coverMimeType: 'image/jpeg' }],
    };
    const file = await zipFile({
      'manifest.json': JSON.stringify(manifest),
      'files/epub-x.epub': new Uint8Array(fixtureBuffer('epub/unsafe.epub')),
      'covers/epub-x.jpg': COVER_BYTES,
    });

    const summary = await restoreBackup(file, 'merge');
    expect(summary).toMatchObject({ restored: 1, skipped: 0, errors: [] });

    const restored = (await getBook('epub-x'))!;
    expect(restored.size).toBeGreaterThan(1000);
    expect(restored.hasCover).toBe(true);
    const stored = new Uint8Array(await (await getFileBlob('epub-x'))!.arrayBuffer());
    const zip = await JSZip.loadAsync(stored);
    const cap1 = await zip.file('OEBPS/text/cap1.xhtml')!.async('string');
    expect(cap1).not.toMatch(/<script/i);
    expect(cap1).not.toMatch(/\son[a-z]+\s*=/i);
    expect(cap1).not.toMatch(/example\.com/i);
    expect(cap1).toContain('Content-Security-Policy');
    expect(cap1).toContain('Este é o capítulo seguro');
    expect(cap1).toContain('Parágrafo final do capítulo seguro');
    expect(await readAll(await getCoverBlob('epub-x'))).toEqual(Array.from(COVER_BYTES));
  });

  it('rejeita arquivos internos corrompidos sem gravar o livro, mas restaura os válidos', async () => {
    const okPdf = makeBook('ok-pdf', { title: 'PDF válido' });
    const badCbz = makeBook('bad-cbz', {
      title: 'CBZ corrompido',
      format: 'cbz',
      fileName: 'quebrado.cbz',
      mimeType: 'application/vnd.comicbook+zip',
    });
    const manifest = {
      app: 'estante',
      version: BACKUP_VERSION,
      kind: 'full',
      books: [okPdf, badCbz],
    };
    const file = await zipFile({
      'manifest.json': JSON.stringify(manifest),
      'files/ok-pdf.pdf': new Uint8Array(fixtureBuffer('pdf/estante-guia.pdf')),
      // Assinatura ZIP seguida de lixo: imita um arquivo trocado dentro do backup.
      'files/bad-cbz.cbz': new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]),
    });

    const summary = await restoreBackup(file, 'merge');
    expect(summary.restored).toBe(1);
    expect(summary.skipped).toBe(1);
    expect(summary.errors).toHaveLength(1);
    expect(summary.errors[0]).toMatch(/CBZ corrompido.*corrompido/);
    expect(await getBook('ok-pdf')).toBeDefined();
    expect(await getBook('bad-cbz')).toBeUndefined();
  });

  it('ignora registros inválidos do manifesto e rejeita backup sem nenhum livro válido', async () => {
    const manifest = {
      app: 'estante',
      version: BACKUP_VERSION,
      kind: 'full',
      books: [
        { id: 'ok-pdf', title: 'PDF válido', format: 'pdf' },
        { id: '../../etc/passwd', title: 'ID malicioso', format: 'pdf' },
        { id: 'formato-ruim', title: 'Formato ruim', format: 'exe' },
        null,
      ],
    };
    const file = await zipFile({
      'manifest.json': JSON.stringify(manifest),
      'files/ok-pdf.pdf': new Uint8Array(fixtureBuffer('pdf/estante-guia.pdf')),
    });
    const summary = await restoreBackup(file, 'merge');
    expect(summary.restored).toBe(1);
    expect(summary.skipped).toBe(3);
    expect(summary.errors).toHaveLength(3);
    const restored = (await getBook('ok-pdf'))!;
    // Campos ausentes ganham padrões seguros; a normalização nunca confia no backup.
    expect(restored).toMatchObject({
      title: 'PDF válido',
      format: 'pdf',
      hasCover: false,
      progress: { percentage: 0 },
      preferences: {},
    });
    expect(restored.fileName).toBe('livro.pdf');
    expect(restored.mimeType).toBe('application/pdf');

    const onlyBad = await zipFile({
      'manifest.json': JSON.stringify({
        app: 'estante',
        version: BACKUP_VERSION,
        kind: 'full',
        books: [{ id: 'formato-ruim', title: 'x', format: 'exe' }],
      }),
    });
    await expectImportError(restoreBackup(onlyBad, 'replace'), /Nenhum livro válido/);
    // O modo substituir não pode apagar a biblioteca se nada for válido.
    expect(await getBook('ok-pdf')).toBeDefined();
  });
});

describe('restauração de backup de progresso', () => {
  it('aplica progresso e preferências apenas a livros existentes', async () => {
    await seedLibrary();
    const file = await jsonFile({
      app: 'estante',
      version: BACKUP_VERSION,
      kind: 'progress',
      exportedAt: new Date().toISOString(),
      books: [
        {
          id: 'pdf-1',
          title: 'Título que não deve sobrescrever',
          format: 'pdf',
          progress: { percentage: 0.875, currentPage: 7, totalPages: 8, updatedAt: 1_800_000_000_000 },
          preferences: { pdf: { zoom: 2, fitMode: 'width' } },
          lastOpenedAt: 1_800_000_000_000,
        },
        {
          id: 'nao-existe',
          title: 'Livro ausente',
          format: 'epub',
          progress: { percentage: 0.5, cfi: 'epubcfi(/6/4!/4/2/2)' },
        },
        { id: 'id inválido!', format: 'pdf' },
      ],
    });

    const summary = await restoreBackup(file, 'merge');
    expect(summary.kind).toBe('progress');
    expect(summary.restored).toBe(1);
    expect(summary.skipped).toBe(2);
    expect(summary.errors).toHaveLength(1);

    const pdf = (await getBook('pdf-1'))!;
    expect(pdf.title).toBe('Guia em PDF');
    expect(pdf.progress).toMatchObject({ percentage: 0.875, currentPage: 7, totalPages: 8 });
    expect(pdf.progress.updatedAt).toBe(1_800_000_000_000);
    expect(pdf.preferences.pdf).toEqual({ zoom: 2, fitMode: 'width' });
    expect(pdf.lastOpenedAt).toBe(1_800_000_000_000);
    // O conteúdo do livro não é tocado.
    expect(await readAll(await getFileBlob('pdf-1'))).toEqual(
      Array.from(new Uint8Array(fixtureBuffer('pdf/estante-guia.pdf'))),
    );
    expect(await getBook('nao-existe')).toBeUndefined();

    // Um backup de progresso nunca remove nem cria livros, mesmo com mode 'replace'.
    const before = await listBooks();
    await restoreBackup(file, 'replace');
    expect((await listBooks()).map((book) => book.id)).toEqual(before.map((book) => book.id));
  });

  it('normaliza valores fora do intervalo no backup de progresso', async () => {
    await seedLibrary();
    const file = await jsonFile({
      app: 'estante',
      version: BACKUP_VERSION,
      kind: 'progress',
      books: [
        {
          id: 'pdf-1',
          format: 'pdf',
          progress: { percentage: 99, currentPage: -3, totalPages: 'oito', cfi: 42 },
          preferences: { pdf: { zoom: 99, fitMode: 'estranho' }, epub: { theme: 'toString', fontSize: 9999 } },
        },
      ],
    });
    const summary = await restoreBackup(file, 'merge');
    expect(summary.restored).toBe(1);
    const pdf = (await getBook('pdf-1'))!;
    expect(pdf.progress).toEqual({ percentage: 1 });
    expect(pdf.preferences.pdf).toEqual({ zoom: 3, fitMode: 'width' });
    expect(pdf.preferences.epub).toEqual({ fontSize: 180, lineHeight: 1.65, theme: 'papel', font: 'serif' });
  });
});

describe('validação de backups', () => {
  it('rejeita arquivos vazios, lixo e ZIP corrompido', async () => {
    await expectImportError(restoreBackup(new File([], 'vazio.zip'), 'merge'), /vazio/);
    await expectImportError(restoreBackup(new File(['isto não é um backup'], 'texto.json'), 'merge'), /não reconhecido|Selecione um backup/);
    await expectImportError(
      restoreBackup(new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 9, 9, 9, 9])], 'ruim.zip'), 'merge'),
      /corrompido ou não é um arquivo ZIP válido/,
    );
  });

  it('rejeita ZIP sem manifesto ou com manifesto corrompido', async () => {
    await expectImportError(restoreBackup(await zipFile({ 'leiame.txt': 'oi' }), 'merge'), /não contém o manifesto/);
    await expectImportError(restoreBackup(await zipFile({ 'manifest.json': '{quebrado' }), 'merge'), /manifesto do backup está corrompido/);
  });

  it.each([
    ['não é do Estante', { app: 'outro', version: 1, kind: 'full', books: [] }, /não foi criado pelo aplicativo Estante/],
    ['versão mais nova', { app: 'estante', version: BACKUP_VERSION + 1, kind: 'full', books: [] }, /versão mais recente/],
    ['versão inválida', { app: 'estante', version: 0, kind: 'full', books: [] }, /versão inválida/],
    ['tipo desconhecido', { app: 'estante', version: 1, kind: 'outro', books: [] }, /Tipo de backup desconhecido/],
    ['lista de livros ausente', { app: 'estante', version: 1, kind: 'full' }, /não contém a lista de livros/],
  ])('rejeita manifesto inválido: %s', async (_label, manifest, pattern) => {
    await expectImportError(
      restoreBackup(await zipFile({ 'manifest.json': JSON.stringify(manifest) }), 'merge'),
      pattern,
    );
  });

  it('recusa manifesto de progresso escondido dentro de um .zip', async () => {
    const zip = await zipFile({
      'manifest.json': JSON.stringify({ app: 'estante', version: 1, kind: 'progress', books: [] }),
    });
    await expectImportError(restoreBackup(zip, 'merge'), /não corresponde ao formato esperado/);
  });

  it('recusa JSON de progresso com campos ausentes/inválidos sem alterar a biblioteca', async () => {
    await seedLibrary();
    await expectImportError(restoreBackup(await jsonFile({ app: 'estante', version: 1, kind: 'progress' }), 'merge'), /lista de livros/);
    await expectImportError(restoreBackup(await jsonFile({ app: 'estante', version: 1, kind: 'full', books: [] }), 'merge'), /não corresponde ao formato esperado/);
    expect(await listBooks()).toHaveLength(2);
  });
});

describe('inspeção prévia do backup', () => {
  it('identifica backup completo e backup de progresso com a contagem de livros', async () => {
    await seedLibrary();
    const full = await buildFullBackup();
    expect(await inspectBackupFile(await backupFile(full.blob, full.fileName))).toEqual({ kind: 'full', bookCount: 2 });
    const progress = await buildProgressBackup();
    expect(await inspectBackupFile(await backupFile(progress.blob, progress.fileName))).toEqual({
      kind: 'progress',
      bookCount: 2,
    });
  });

  it('recusa arquivos que não são backups do Estante', async () => {
    await expect(inspectBackupFile(new File(['nada'], 'x.json'))).rejects.toBeInstanceOf(ImportError);
    await expect(
      inspectBackupFile(await zipFile({ 'manifest.json': JSON.stringify({ app: 'estante', version: 1, kind: 'progress', books: [] }) })),
    ).rejects.toThrow(/não corresponde ao formato esperado/);
  });
});
