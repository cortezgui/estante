import type { BookMetadata } from '../../types';
import { createThumbnailFromBlob, titleFromFileName } from '../../lib/utils';
import { openCbrArchive, openCbzArchive, type ComicArchive } from '../comic/archive';
import { ImportError } from './errors';
import type { PreparedBook, ProgressReporter } from './types';

function cleanInfoText(value: string, maxLength: number): string {
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function readInfoField(doc: Document, tag: string, maxLength: number): string {
  const wanted = tag.toLowerCase();
  for (const node of Array.from(doc.getElementsByTagName('*'))) {
    const name = (node.localName || node.nodeName.split(':').pop() || '').toLowerCase();
    if (name === wanted) {
      const text = cleanInfoText(node.textContent ?? '', maxLength);
      if (text) return text;
    }
  }
  return '';
}

/**
 * Extrai título, autor e metadados do ComicInfo.xml (convenção ComicRack).
 * O XML é tratado apenas como dados: nada do arquivo é interpretado como HTML
 * ou markup, e um ComicInfo inválido é simplesmente ignorado.
 */
export function parseComicInfo(xml: string | null): {
  title?: string;
  author?: string;
  metadata: BookMetadata;
} {
  if (!xml) return { metadata: {} };
  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length > 0) return { metadata: {} };
    const title = readInfoField(doc, 'Title', 300) || readInfoField(doc, 'Series', 300);
    const author = readInfoField(doc, 'Writer', 200);
    const metadata: BookMetadata = {};
    const publisher = readInfoField(doc, 'Publisher', 160);
    const language = readInfoField(doc, 'LanguageISO', 40);
    const description = readInfoField(doc, 'Summary', 1200);
    if (publisher) metadata.publisher = publisher;
    if (language) metadata.language = language;
    if (description) metadata.description = description;
    return { title: title || undefined, author: author || undefined, metadata };
  } catch {
    return { metadata: {} };
  }
}

async function buildComicPrepared(
  format: 'cbz' | 'cbr',
  fileName: string,
  buffer: ArrayBuffer,
  report: ProgressReporter,
  openArchive: () => Promise<ComicArchive>,
): Promise<PreparedBook> {
  report(0.15, format === 'cbz' ? 'Abrindo CBZ' : 'Descompactando CBR');
  const archive = await openArchive();
  try {
    report(0.72, 'Extraindo capa');
    let cover: Blob | null = null;
    try {
      const firstPage = await archive.getPageBlob(0);
      cover = await createThumbnailFromBlob(firstPage, 480, 720);
    } catch {
      cover = null;
    }
    const info = parseComicInfo(archive.comicInfo);
    const mimeType = format === 'cbz' ? 'application/vnd.comicbook+zip' : 'application/vnd.comicbook-rar';
    return {
      format,
      title: info.title || titleFromFileName(fileName),
      author: info.author,
      metadata: { ...info.metadata, pageCount: archive.pageCount },
      cover,
      storedData: buffer,
      mimeType,
      fileName,
      size: buffer.byteLength,
    };
  } finally {
    archive.dispose();
  }
}

export async function inspectCbz(
  fileName: string,
  buffer: ArrayBuffer,
  report: ProgressReporter,
): Promise<PreparedBook> {
  return buildComicPrepared('cbz', fileName, buffer, report, () => openCbzArchive(buffer));
}

export async function inspectCbr(
  fileName: string,
  buffer: ArrayBuffer,
  report: ProgressReporter,
): Promise<PreparedBook> {
  return buildComicPrepared('cbr', fileName, buffer, report, () =>
    openCbrArchive(buffer, (done, total) => {
      report(0.15 + (done / Math.max(total, 1)) * 0.5, 'Descompactando CBR');
    }),
  );
}

export function validateComicResult(result: PreparedBook): void {
  if (!result.metadata.pageCount || result.metadata.pageCount < 1) {
    throw new ImportError('O arquivo de quadrinhos não contém páginas.');
  }
}
