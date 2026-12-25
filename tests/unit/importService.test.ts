import { describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { getBook, getFileBlob, listBooks } from '../../src/db/database';
import { ImportError } from '../../src/features/import/errors';
import { parseComicInfo } from '../../src/features/import/comic';
import { detectFormat, importFile } from '../../src/features/import/importService';
import { fixtureBuffer, fixtureFile, readFixtureManifest, type FixtureManifestEntry } from './fixtures';

const manifest = readFixtureManifest().fixtures;
const valid = manifest.filter((entry) => entry.expected.ok);
const invalid = manifest.filter((entry) => !entry.expected.ok);

// Em produção o Vite resolve o import `?url` para o arquivo do worker. No Node
// (Vitest) apontamos para o arquivo real em node_modules para o PDF.js usar o
// worker em modo "fake worker".
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', async () => {
  const { pathToFileURL } = await import('node:url');
  const path = await import('node:path');
  return {
    default: pathToFileURL(path.resolve(process.cwd(), 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs')).href,
  };
});

describe('detecção de formato', () => {
  it('reconhece os quatro formatos válidos pela extensão', async () => {
    const expectations: Record<string, string> = {
      'pdf/estante-guia.pdf': 'pdf',
      'epub/estante-cronicas.epub': 'epub',
      'cbz/estante-quadrinhos.cbz': 'cbz',
      'cbr/estante-quadrinhos.cbr': 'cbr',
    };
    for (const [file, format] of Object.entries(expectations)) {
      expect(await detectFormat(path.basename(file), fixtureBuffer(file))).toBe(format);
    }
  });

  it('identifica pelo conteúdo quando a extensão não é conhecida', async () => {
    expect(await detectFormat('arquivo', fixtureBuffer('pdf/estante-guia.pdf'))).toBe('pdf');
    expect(await detectFormat('arquivo.bin', fixtureBuffer('epub/estante-cronicas.epub'))).toBe('epub');
    expect(await detectFormat('arquivo.bin', fixtureBuffer('cbz/estante-quadrinhos.cbz'))).toBe('cbz');
    expect(await detectFormat('arquivo.bin', fixtureBuffer('cbr/estante-quadrinhos.cbr'))).toBe('cbr');
  });

  it('rejeita extensão conhecida que não combina com o conteúdo', async () => {
    const cbz = fixtureBuffer('cbz/estante-quadrinhos.cbz');
    const cbr = fixtureBuffer('cbr/estante-quadrinhos.cbr');
    const pdf = fixtureBuffer('pdf/estante-guia.pdf');
    await expect(detectFormat('falso.pdf', cbz)).rejects.toThrow(/extensão \.pdf/);
    await expect(detectFormat('falso.epub', cbr)).rejects.toThrow(/pacote EPUB válido/);
    await expect(detectFormat('falso.cbz', cbr)).rejects.toThrow(/ZIP válido/);
    await expect(detectFormat('falso.cbz', pdf)).rejects.toThrow(/ZIP válido/);
    await expect(detectFormat('falso.cbr', cbz)).rejects.toThrow(/RAR válido/);
    await expect(detectFormat('falso.cbr', pdf)).rejects.toThrow(/RAR válido/);
  });

  it('rejeita conteúdo não reconhecido com mensagem em português', async () => {
    await expect(detectFormat('nota.txt', fixtureBuffer('invalid/nota.txt'))).rejects.toThrow(
      /Formato não reconhecido/,
    );
    await expect(detectFormat('arquivo', fixtureBuffer('invalid/nota.txt'))).rejects.toBeInstanceOf(ImportError);
  });

  it('classifica ZIP sem estrutura conhecida como não reconhecido', async () => {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    zip.file('leiame.txt', 'olá');
    const buffer = await zip.generateAsync({ type: 'arraybuffer' });
    await expect(detectFormat('pacote.zip', buffer)).rejects.toThrow(/Formato não reconhecido/);
  });
});

describe('importação de arquivos válidos', () => {
  it('importa todos os fixtures válidos do manifesto com metadados e cópia persistida', async () => {
    for (const entry of valid) {
      const file = fixtureFile(entry.path);
      const progress: number[] = [];
      const book = await importFile(file, { onProgress: (fraction) => progress.push(fraction) });

      expect(book.format).toBe(entry.kind);
      expect(book.fileName).toBe(path.basename(entry.path));
      expect(book.size).toBeGreaterThan(0);
      expect(book.progress).toEqual({ percentage: 0 });
      expect(book.preferences).toEqual({});
      if (entry.expected.title) expect(book.title).toBe(entry.expected.title);
      if (entry.expected.author) expect(book.author).toBe(entry.expected.author);
      if (entry.expected.pageCount) {
        expect(book.metadata.pageCount).toBe(entry.expected.pageCount);
        expect(book.size).toBe(entry.size);
      }
      if (entry.expected.chapterCount) expect(book.metadata.chapterCount).toBe(entry.expected.chapterCount);
      expect(progress.length).toBeGreaterThan(0);
      expect(progress[progress.length - 1]).toBe(1);

      // O registro e o binário ficam no IndexedDB, prontos para reabrir sem o arquivo original.
      const stored = await getBook(book.id);
      expect(stored).toEqual(book);
      const blob = await getFileBlob(book.id);
      expect(blob).toBeInstanceOf(Blob);
      const storedBytes = new Uint8Array(await blob!.arrayBuffer());
      const original = new Uint8Array(fixtureBuffer(entry.path));
      if (entry.kind === 'epub') {
        // EPUB é regravado após a higienização: mesmo mime e conteúdo legível.
        expect(storedBytes.byteLength).toBeGreaterThan(100);
        expect(new TextDecoder().decode(storedBytes.slice(0, 2))).toBe('PK');
      } else {
        expect(storedBytes.byteLength).toBe(original.byteLength);
        expect(storedBytes[0]).toBe(original[0]);
        expect(storedBytes[storedBytes.byteLength - 1]).toBe(original[original.byteLength - 1]);
      }
    }
    expect((await listBooks())).toHaveLength(valid.length);
  });

  it('extrai metadados do ComicInfo.xml e ignora XML inválido ou campos ausentes', async () => {
    const info = parseComicInfo(`<?xml version="1.0"?>
      <ComicInfo><Title>  Minha   HQ  </Title><Writer>Fulana de Tal</Writer>
      <Series>Não deve substituir o título</Series><Number>3</Number>
      <Publisher>Editora X</Publisher><LanguageISO>pt-BR</LanguageISO>
      <Summary>Resumo\ncom quebras.</Summary></ComicInfo>`);
    expect(info.title).toBe('Minha HQ');
    expect(info.author).toBe('Fulana de Tal');
    expect(info.metadata).toEqual({
      publisher: 'Editora X',
      language: 'pt-BR',
      description: 'Resumo com quebras.',
    });

    // Sem Title, usa Series como título.
    expect(parseComicInfo('<ComicInfo><Series>Série Y</Series></ComicInfo>').title).toBe('Série Y');
    // Texto com aparência de HTML continua sendo apenas texto.
    const malicious = parseComicInfo('<ComicInfo><Title>&lt;script&gt;alert(1)&lt;/script&gt;HQ</Title><Writer><![CDATA[<img src=x onerror=alert(1)>]]></Writer></ComicInfo>');
    expect(malicious.title).toBe('<script>alert(1)</script>HQ');
    expect(malicious.author).toBe('<img src=x onerror=alert(1)>');
    // XML quebrado ou ausente não derruba a importação.
    expect(parseComicInfo('<ComicInfo><Title>sem fechamento').metadata).toEqual({});
    expect(parseComicInfo(null)).toEqual({ metadata: {} });
  });

  it('descarta o conteúdo ativo do EPUB já na importação', async () => {
    const book = await importFile(fixtureFile('epub/unsafe.epub'));
    const blob = await getFileBlob(book.id);
    const bytes = new Uint8Array(await blob!.arrayBuffer());
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(bytes);
    const names = Object.keys(zip.files);
    expect(names.filter((name) => !zip.files[name].dir)[0]).toBe('mimetype');
    const allowedNamespace = /^https?:\/\/(www\.w3\.org|www\.idpf\.org|www\.daisy\.org|purl\.org)\//i;
    for (const name of names) {
      if (!/\.(xhtml|html|css|xml|opf|ncx)$/i.test(name)) continue;
      const content = await zip.file(name)!.async('string');
      expect(content, name).not.toMatch(/<script/i);
      expect(content, name).not.toMatch(/\son[a-z]+\s*=/i);
      expect(content, name).not.toMatch(/@import/i);
      expect(content, name).not.toMatch(/example\.com/i);
      const urls = content.match(/https?:\/\/[^\s"'<>)]+/gi) ?? [];
      expect(urls.filter((url) => !allowedNamespace.test(url)), name).toEqual([]);
    }
  });
});

describe('rejeição de arquivos inválidos', () => {
  it.each(invalid)('rejeita $path com mensagem legível', async (entry: FixtureManifestEntry) => {
    const expected = entry.expected.errorIncludes!;
    if (entry.path === 'invalid/senha.cbr') {
      // O CBR com senha depende do WASM; é coberto em comicArchive.test.ts e nos testes E2E.
      expect(expected).toBe('senha');
      return;
    }
    await expect(importFile(fixtureFile(entry.path))).rejects.toThrow(new RegExp(expected, 'i'));
    expect(await listBooks()).toHaveLength(0);
  });

  it('rejeita arquivo vazio antes mesmo de ler o conteúdo', async () => {
    await expect(importFile(fixtureFile('invalid/vazio.pdf'))).rejects.toThrow(/vazio/i);
    await expect(importFile(new File([], 'vazio.cbz'))).rejects.toThrow(/vazio/i);
  });

  it('rejeita arquivo acima do limite de 1 GB', async () => {
    const huge = fixtureFile('invalid/nota.txt');
    Object.defineProperty(huge, 'size', { value: 1024 * 1024 * 1024 + 1 });
    await expect(importFile(huge)).rejects.toThrow(/limite de 1 GB/);
  });
});
