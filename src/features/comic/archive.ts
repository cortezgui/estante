import JSZip from 'jszip';
import {
  asBlobPart,
  guessMimeTypeFromName,
  naturalCompare,
  zipEntryUncompressedSize,
} from '../../lib/utils';
import { ImportError } from '../import/errors';

export const MAX_COMIC_UNCOMPRESSED_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
/** Tamanho máximo aceito para o ComicInfo.xml (metadados em texto). */
const MAX_COMIC_INFO_BYTES = 512 * 1024;

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'jfif', 'png', 'webp', 'gif', 'avif', 'bmp']);

function isComicInfoPath(path: string): boolean {
  const base = path.replace(/\\/g, '/').split('/').pop() ?? '';
  return base.toLowerCase() === 'comicinfo.xml';
}

function extensionOfPath(path: string): string {
  const base = path.split('/').pop() ?? path;
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/** Filtra apenas imagens de página, ignorando metadados e lixo de sistema. */
export function isComicImagePath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length === 0) return false;
  const base = parts[parts.length - 1];
  if (base.startsWith('.')) return false;
  if (parts.some((part) => part === '__MACOSX' || part === '.' || part === '..')) return false;
  if (normalized.endsWith('/')) return false;
  return IMAGE_EXTENSIONS.has(extensionOfPath(base));
}

export function sortComicPaths(paths: string[]): string[] {
  return [...paths].sort((a, b) => naturalCompare(a.replace(/\\/g, '/'), b.replace(/\\/g, '/')));
}

function normalizeArchiveName(name: string): string {
  return name.replace(/\\/g, '/').replace(/^\/+/, '');
}

export function comicImageMime(path: string): string {
  const mime = guessMimeTypeFromName(path);
  if (mime === 'image/jpeg' || mime.startsWith('image/')) return mime;
  return 'image/jpeg';
}

export interface ComicArchive {
  pageNames: string[];
  pageCount: number;
  /** Conteúdo bruto do ComicInfo.xml, quando presente e dentro do limite. */
  comicInfo: string | null;
  getPageBlob(index: number): Promise<Blob>;
  dispose(): void;
}

interface ZipPageEntry {
  name: string;
  entry: JSZip.JSZipObject;
}

export async function openCbzArchive(buffer: ArrayBuffer): Promise<ComicArchive> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new ImportError('O arquivo CBZ não é um pacote ZIP válido ou está corrompido.');
  }

  let totalUncompressed = 0;
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    totalUncompressed += zipEntryUncompressedSize(entry);
    if (totalUncompressed > MAX_COMIC_UNCOMPRESSED_BYTES) {
      throw new ImportError(
        'Este CBZ ultrapassa o limite de 2 GB de imagens descompactadas e não pode ser aberto com segurança.',
      );
    }
  }

  const names = Object.keys(zip.files).filter((name) => isComicImagePath(name));
  const ordered = sortComicPaths(names);
  if (ordered.length === 0) {
    throw new ImportError(
      'O arquivo CBZ não contém imagens compatíveis (JPG, PNG, WebP, GIF, AVIF ou BMP).',
    );
  }

  let comicInfo: string | null = null;
  const infoName = Object.keys(zip.files).find(
    (name) => !zip.files[name].dir && isComicInfoPath(name),
  );
  if (infoName) {
    const infoEntry = zip.files[infoName];
    if (zipEntryUncompressedSize(infoEntry) <= MAX_COMIC_INFO_BYTES) {
      try {
        comicInfo = await infoEntry.async('string');
      } catch {
        comicInfo = null;
      }
    }
  }

  const pages: ZipPageEntry[] = ordered.map((name) => ({ name, entry: zip.files[name] }));

  return {
    pageNames: ordered,
    pageCount: pages.length,
    comicInfo,
    async getPageBlob(index: number): Promise<Blob> {
      const page = pages[index];
      if (!page) throw new ImportError('Página não encontrada neste CBZ.');
      try {
        const bytes = await page.entry.async('uint8array');
        return new Blob([asBlobPart(bytes)], { type: comicImageMime(page.name) });
      } catch {
        throw new ImportError('Não foi possível ler esta página do CBZ. O arquivo pode estar corrompido.');
      }
    },
    dispose() {
      // O JSZip não mantém recursos externos; a liberação ocorre com o GC.
    },
  };
}

type UnrarModule = typeof import('node-unrar-js');

let unrarWasmPromise: Promise<ArrayBuffer> | null = null;

function fetchUnrarWasm(): Promise<ArrayBuffer> {
  if (!unrarWasmPromise) {
    const wasmUrl = new URL('unrar.wasm', document.baseURI).href;
    unrarWasmPromise = fetch(wasmUrl)
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.arrayBuffer();
      })
      .catch((error) => {
        unrarWasmPromise = null;
        throw new ImportError(
          'Não foi possível carregar o componente de leitura de arquivos RAR. Conecte-se uma vez e tente novamente.',
          { cause: error },
        );
      });
  }
  return unrarWasmPromise;
}

async function loadUnrar(): Promise<{ module: UnrarModule; wasmBinary: ArrayBuffer }> {
  const [module, wasmBinary] = await Promise.all([import('node-unrar-js'), fetchUnrarWasm()]);
  return { module, wasmBinary };
}

interface UnrarErrorLike {
  reason?: string;
  message?: string;
}

export function describeCbrError(error: unknown): string {
  if (error instanceof ImportError) return error.message;
  const reason = (error as UnrarErrorLike | null)?.reason ?? '';
  if (reason === 'ERAR_MISSING_PASSWORD' || reason === 'ERAR_BAD_PASSWORD') {
    return 'Este CBR está protegido por senha. Remova a senha no computador e importe novamente.';
  }
  if (reason === 'ERAR_BAD_DATA' || reason === 'ERAR_BAD_ARCHIVE' || reason === 'ERAR_UNKNOWN_FORMAT') {
    return 'Não foi possível abrir o CBR. O arquivo pode estar corrompido ou usar um formato RAR não suportado.';
  }
  return 'Não foi possível abrir o CBR. O arquivo pode estar corrompido, protegido por senha ou usar volumes múltiplos.';
}

export interface CbrExtractionProgress {
  (done: number, total: number): void;
}

/**
 * Extrai as páginas de um CBR usando o unrar oficial compilado para WebAssembly.
 * O arquivo inteiro é processado em memória; o limite de 2 GB descompactados
 * evita tentativas obviamente inviáveis em celulares.
 */
export async function openCbrArchive(
  buffer: ArrayBuffer,
  onProgress?: CbrExtractionProgress,
): Promise<ComicArchive> {
  const { module, wasmBinary } = await loadUnrar();
  let allHeaders: { name: string; encrypted: boolean; unpSize: number; directory: boolean }[] = [];
  try {
    const extractor = await module.createExtractorFromData({ data: buffer, wasmBinary });
    const list = extractor.getFileList();
    allHeaders = Array.from(list.fileHeaders).map((header) => ({
      name: normalizeArchiveName(header.name),
      encrypted: header.flags.encrypted,
      unpSize: header.unpSize,
      directory: header.flags.directory,
    }));


    const imageHeaders = allHeaders.filter((header) => !header.directory && isComicImagePath(header.name));
    if (imageHeaders.length === 0) {
      throw new ImportError(
        'O arquivo CBR não contém imagens compatíveis (JPG, PNG, WebP, GIF, AVIF ou BMP).',
      );
    }
    if (imageHeaders.some((header) => header.encrypted)) {
      throw new ImportError('Este CBR está protegido por senha. Remova a senha no computador e importe novamente.');
    }

    const totalUncompressed = imageHeaders.reduce((sum, header) => sum + (header.unpSize || 0), 0);
    if (totalUncompressed > MAX_COMIC_UNCOMPRESSED_BYTES) {
      throw new ImportError(
        'Este CBR ultrapassa o limite de 2 GB de imagens descompactadas e não pode ser aberto com segurança.',
      );
    }

    const validNames = new Set(imageHeaders.map((header) => header.name));
    // O ComicInfo.xml é lido apenas como texto para metadados; nunca é exibido como HTML.
    const infoHeader = allHeaders.find(
      (header) =>
        !header.directory &&
        !header.encrypted &&
        isComicInfoPath(header.name) &&
        (header.unpSize || 0) <= MAX_COMIC_INFO_BYTES,
    );
    const infoName = infoHeader?.name ?? null;
    const extracted = extractor.extract({
      files: (header) => {
        const name = normalizeArchiveName(header.name);
        return validNames.has(name) || name === infoName;
      },
    });
    const blobs = new Map<string, Blob>();
    let comicInfo: string | null = null;
    let done = 0;
    for (const file of extracted.files) {
      const name = normalizeArchiveName(file.fileHeader.name);
      if (file.extraction) {
        if (name === infoName) {
          comicInfo = new TextDecoder().decode(file.extraction).slice(0, MAX_COMIC_INFO_BYTES);
        } else {
          blobs.set(name, new Blob([asBlobPart(file.extraction)], { type: comicImageMime(name) }));
        }
      }
      if (validNames.has(name)) {
        done += 1;
        onProgress?.(done, imageHeaders.length);
      }
    }

    const orderedNames = sortComicPaths(
      imageHeaders.map((header) => header.name).filter((name) => blobs.has(name)),
    );
    if (orderedNames.length === 0) {
      throw new ImportError('Não foi possível extrair imagens deste CBR. O arquivo pode estar corrompido.');
    }

    return {
      pageNames: orderedNames,
      pageCount: orderedNames.length,
      comicInfo,
      async getPageBlob(index: number): Promise<Blob> {
        const name = orderedNames[index];
        const blob = name ? blobs.get(name) : undefined;
        if (!blob) throw new ImportError('Página não encontrada neste CBR.');
        return blob;
      },
      dispose() {
        blobs.clear();
      },
    };
  } catch (error) {
    throw new ImportError(describeCbrError(error), { cause: error });
  }
}
