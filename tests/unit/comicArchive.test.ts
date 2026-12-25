import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  comicImageMime,
  isComicImagePath,
  openCbrArchive,
  openCbzArchive,
  sortComicPaths,
} from '../../src/features/comic/archive';
import { fixtureBuffer } from './fixtures';

beforeAll(() => {
  const wasmPath = path.join(process.cwd(), 'public', 'unrar.wasm');
  vi.stubGlobal('fetch', async (input: unknown) => {
    const url = String(input);
    if (!url.endsWith('/unrar.wasm')) return new Response('não encontrado', { status: 404 });
    const fs = await import('node:fs/promises');
    const data = await fs.readFile(wasmPath);
    return new Response(new Uint8Array(data), { status: 200 });
  });
});

describe('seleção e ordenação de páginas de quadrinhos', () => {
  it('aceita apenas imagens de página e ignora lixo de sistema', () => {
    expect(isComicImagePath('paginas/pagina-1.jpg')).toBe(true);
    expect(isComicImagePath('PAGINA-2.JPEG')).toBe(true);
    expect(isComicImagePath('a/b/c.png')).toBe(true);
    expect(isComicImagePath('a.webp')).toBe(true);
    expect(isComicImagePath('a.avif')).toBe(true);
    expect(isComicImagePath('a.bmp')).toBe(true);
    expect(isComicImagePath('a.gif')).toBe(true);
    expect(isComicImagePath('ComicInfo.xml')).toBe(false);
    expect(isComicImagePath('__MACOSX/._pagina-1.jpg')).toBe(false);
    expect(isComicImagePath('pasta/.DS_Store')).toBe(false);
    expect(isComicImagePath('pasta/.oculta.png')).toBe(false);
    expect(isComicImagePath('pasta/')).toBe(false);
    expect(isComicImagePath('pasta/svg.svg')).toBe(false);
    expect(isComicImagePath('pasta/hq.cbz')).toBe(false);
  });

  it('ordena por número natural e trata barras invertidas', () => {
    expect(sortComicPaths(['pg-10.jpg', 'pg-2.jpg', 'pg-1.jpg', 'pg-11.jpg'])).toEqual([
      'pg-1.jpg',
      'pg-2.jpg',
      'pg-10.jpg',
      'pg-11.jpg',
    ]);
    expect(sortComicPaths(['b\\2.png', 'a\\10.png', 'a\\2.png'])).toEqual(['a\\2.png', 'a\\10.png', 'b\\2.png']);
  });

  it('define o MIME pela extensão', () => {
    expect(comicImageMime('a.jpg')).toBe('image/jpeg');
    expect(comicImageMime('a.png')).toBe('image/png');
    expect(comicImageMime('a.webp')).toBe('image/webp');
    expect(comicImageMime('a.desconhecida')).toBe('image/jpeg');
  });
});

describe('abertura de CBZ', () => {
  it('extrai as 10 páginas na ordem, ignorando ComicInfo.xml e __MACOSX', async () => {
    const archive = await openCbzArchive(fixtureBuffer('cbz/estante-quadrinhos.cbz'));
    expect(archive.pageCount).toBe(10);
    expect(archive.pageNames).toEqual(
      Array.from({ length: 10 }, (_, index) => `paginas/pagina-${index + 1}.jpg`),
    );
    expect(archive.comicInfo).toContain('<Title>Estante em Quadrinhos</Title>');
    expect(archive.comicInfo).toContain('<Writer>Equipe Estante</Writer>');
    expect(archive.comicInfo).not.toContain('leia-me.txt');
    const first = await archive.getPageBlob(0);
    expect(first.type).toBe('image/jpeg');
    const header = new Uint8Array(await first.arrayBuffer()).slice(0, 3);
    expect(Array.from(header)).toEqual([0xff, 0xd8, 0xff]);
    const last = await archive.getPageBlob(9);
    expect(last.size).toBeGreaterThan(1000);
    await expect(archive.getPageBlob(10)).rejects.toThrow(/não encontrada/);
    archive.dispose();
  });

  it('rejeita CBZ sem imagens, truncado e que não é ZIP', async () => {
    await expect(openCbzArchive(fixtureBuffer('invalid/cbz-sem-imagens.cbz'))).rejects.toThrow(
      /não contém imagens/,
    );
    await expect(openCbzArchive(fixtureBuffer('invalid/cbz-truncado.cbz'))).rejects.toThrow(/corrompido/);
    await expect(openCbzArchive(fixtureBuffer('invalid/rar-como-cbz.cbz'))).rejects.toThrow(/corrompido/);
  });

  it('impede abrir um CBZ cujo conteúdo descompactado passa de 2 GB', async () => {
    // ZIP mínimo com uma entrada declarando 3 GB descompactados no cabeçalho central.
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    zip.file('pagina-1.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
    const buffer = await zip.generateAsync({ type: 'arraybuffer' });
    const view = new DataView(buffer);
    // Procura a assinatura do cabeçalho central (PK\x01\x02) e altera o tamanho descompactado.
    for (let i = 0; i < view.byteLength - 4; i += 1) {
      if (view.getUint8(i) === 0x50 && view.getUint8(i + 1) === 0x4b && view.getUint8(i + 2) === 0x01 && view.getUint8(i + 3) === 0x02) {
        view.setUint32(i + 24, 0xc0000000, true);
        break;
      }
    }
    await expect(openCbzArchive(buffer)).rejects.toThrow(/2 GB/);
  });
});

describe('abertura de CBR (RAR5 via WASM)', () => {
  it('extrai as 8 páginas JPEG do CBR real', async () => {
    const archive = await openCbrArchive(fixtureBuffer('cbr/estante-quadrinhos.cbr'));
    expect(archive.pageCount).toBe(8);
    expect(archive.pageNames).toEqual(
      Array.from({ length: 8 }, (_, index) => `pagina-${index + 1}.jpg`),
    );
    expect(archive.comicInfo).toContain('<Title>Estante em Quadrinhos</Title>');
    expect(archive.comicInfo).toContain('<Publisher>Editora Estante</Publisher>');
    for (let index = 0; index < archive.pageCount; index += 1) {
      const blob = await archive.getPageBlob(index);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      expect(blob.type).toBe('image/jpeg');
      expect(bytes[0]).toBe(0xff);
      expect(bytes[1]).toBe(0xd8);
      expect(bytes[2]).toBe(0xff);
      expect(bytes.byteLength).toBeGreaterThan(1000);
    }
    await expect(archive.getPageBlob(99)).rejects.toThrow(/não encontrada/);
    archive.dispose();
  });

  it('informa que o CBR está protegido por senha', async () => {
    await expect(openCbrArchive(fixtureBuffer('invalid/senha.cbr'))).rejects.toThrow(/senha/i);
  });

  it('rejeita CBR que não é RAR', async () => {
    await expect(openCbrArchive(fixtureBuffer('invalid/zip-como-cbr.cbr'))).rejects.toThrow(/corrompido/);
  });
});
