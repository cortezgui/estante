import JSZip from 'jszip';
import { saveBook } from '../../db/database';
import { hasPdfMagic, hasRarMagic, hasZipMagic } from '../../lib/magic';
import { createId, formatBytes, formatFromExtension, titleFromFileName } from '../../lib/utils';
import type { BookFormat, BookRecord } from '../../types';
import { isComicImagePath } from '../comic/archive';
import { inspectCbr, inspectCbz, validateComicResult } from './comic';
import { describeError, ImportError } from './errors';
import { inspectEpub } from './epub';
import { inspectPdf } from './pdf';
import type { PreparedBook } from './types';

export const MAX_IMPORT_FILE_BYTES = 1024 * 1024 * 1024; // 1 GB

const MIME_BY_FORMAT: Record<BookFormat, string> = {
  pdf: 'application/pdf',
  epub: 'application/epub+zip',
  cbz: 'application/vnd.comicbook+zip',
  cbr: 'application/vnd.comicbook-rar',
};

async function sniffZipFormat(buffer: ArrayBuffer): Promise<'epub' | 'cbz' | null> {
  try {
    const zip = await JSZip.loadAsync(buffer);
    const names = Object.keys(zip.files);
    const hasContainer = names.some((name) => name.toLowerCase() === 'meta-inf/container.xml');
    const mimetype = zip.file('mimetype');
    if (mimetype) {
      const value = (await mimetype.async('string')).trim();
      if (value === 'application/epub+zip' || (value === '' && hasContainer)) return 'epub';
    }
    if (hasContainer) return 'epub';
    if (names.some((name) => isComicImagePath(name))) return 'cbz';
    return null;
  } catch {
    return null;
  }
}

/**
 * Identifica o formato combinando extensão e assinatura binária. Extensões
 * conhecidas precisam combinar com o conteúdo; extensões desconhecidas podem
 * ser reconhecidas pelo conteúdo (útil ao arrastar arquivos renomeados).
 */
export async function detectFormat(fileName: string, buffer: ArrayBuffer): Promise<BookFormat> {
  const bytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 1024));
  const extensionFormat = formatFromExtension(fileName);
  const pdf = hasPdfMagic(bytes);
  const zip = hasZipMagic(bytes);
  const rar = hasRarMagic(bytes);

  if (extensionFormat === 'pdf') {
    if (!pdf) throw new ImportError('O arquivo tem extensão .pdf, mas não contém um PDF válido.');
    return 'pdf';
  }
  if (extensionFormat === 'epub') {
    if (!zip) throw new ImportError('O arquivo tem extensão .epub, mas não é um pacote EPUB válido.');
    return 'epub';
  }
  if (extensionFormat === 'cbz') {
    if (!zip) throw new ImportError('O arquivo tem extensão .cbz, mas não é um arquivo ZIP válido.');
    return 'cbz';
  }
  if (extensionFormat === 'cbr') {
    if (!rar) throw new ImportError('O arquivo tem extensão .cbr, mas não é um arquivo RAR válido.');
    return 'cbr';
  }

  // Extensão desconhecida ou ausente: identifica pelo conteúdo.
  if (pdf) return 'pdf';
  if (rar) return 'cbr';
  if (zip) {
    const sniffed = await sniffZipFormat(buffer);
    if (sniffed) return sniffed;
  }
  throw new ImportError(
    'Formato não reconhecido. Importe arquivos PDF, EPUB, CBZ ou CBR.',
  );
}

async function prepareBook(
  fileName: string,
  buffer: ArrayBuffer,
  report: (fraction: number, stage: string) => void,
): Promise<PreparedBook> {
  const format = await detectFormat(fileName, buffer);
  let prepared: PreparedBook;
  switch (format) {
    case 'pdf':
      prepared = await inspectPdf(fileName, buffer, report);
      break;
    case 'epub':
      prepared = await inspectEpub(fileName, buffer, report);
      break;
    case 'cbz':
      prepared = await inspectCbz(fileName, buffer, report);
      validateComicResult(prepared);
      break;
    case 'cbr':
      prepared = await inspectCbr(fileName, buffer, report);
      validateComicResult(prepared);
      break;
  }
  if (!prepared.title.trim()) prepared.title = titleFromFileName(fileName);
  return prepared;
}

export interface ImportFileOptions {
  onProgress?: (fraction: number, stage: string) => void;
}

/**
 * Valida, extrai metadados/capa e persiste uma cópia do arquivo no IndexedDB.
 * Nenhum dado sai do dispositivo.
 */
export async function importFile(file: File, options: ImportFileOptions = {}): Promise<BookRecord> {
  const report = (fraction: number, stage: string) => {
    options.onProgress?.(Math.min(1, Math.max(0, fraction)), stage);
  };

  if (file.size === 0) {
    throw new ImportError('O arquivo está vazio e não pode ser importado.');
  }
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    throw new ImportError(
      `"${file.name}" tem ${formatBytes(file.size)} e ultrapassa o limite de 1 GB por arquivo.`,
    );
  }

  report(0.03, 'Lendo arquivo');
  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch (error) {
    throw new ImportError(`Não foi possível ler "${file.name}". Tente novamente.`, { cause: error });
  }

  let prepared: PreparedBook;
  try {
    prepared = await prepareBook(file.name, buffer, (fraction, stage) => {
      report(0.06 + fraction * 0.84, stage);
    });
  } catch (error) {
    if (error instanceof ImportError) throw error;
    throw new ImportError(
      describeError(error, `Não foi possível processar "${file.name}". O arquivo pode estar corrompido.`),
      { cause: error },
    );
  }

  const book: BookRecord = {
    id: createId(),
    title: prepared.title,
    author: prepared.author,
    format: prepared.format,
    fileName: prepared.fileName,
    mimeType: MIME_BY_FORMAT[prepared.format],
    size: prepared.size,
    addedAt: Date.now(),
    hasCover: Boolean(prepared.cover),
    coverMimeType: prepared.cover?.type,
    metadata: prepared.metadata,
    progress: { percentage: 0 },
    preferences: {},
  };

  report(0.95, 'Salvando na biblioteca');
  try {
    await saveBook(book, prepared.storedData, prepared.cover);
  } catch (error) {
    throw new ImportError(
      describeError(
        error,
        'Não foi possível salvar o livro no armazenamento local. Verifique o espaço disponível.',
      ),
      { cause: error },
    );
  }
  report(1, 'Importado');
  return book;
}
