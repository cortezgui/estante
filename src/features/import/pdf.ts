import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { canvasToBlob, titleFromFileName } from '../../lib/utils';
import type { BookMetadata } from '../../types';
import { ImportError } from './errors';
import type { PreparedBook, ProgressReporter } from './types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export const PDF_MIME = 'application/pdf';

function cleanPdfText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function isUsefulTitle(value: string): boolean {
  if (!value) return false;
  return !/^(untitled|sem t[ií]tulo|unknown|t[ií]tulo|documento sem t[ií]tulo|microsoft word\b.*)$/i.test(value);
}

function isUsefulAuthor(value: string): boolean {
  if (!value) return false;
  return !/^(unknown|desconhecido|anonymous|an[oô]nimo|autor desconhecido|administrador|user|usu[aá]rio)$/i.test(
    value,
  );
}

export function describePdfError(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : '';
  if (name === 'PasswordException' || /password/i.test(message)) {
    return 'Este PDF está protegido por senha. Remova a senha no computador e importe novamente.';
  }
  if (name === 'InvalidPDFException' || /invalid pdf/i.test(message)) {
    return 'O arquivo PDF está corrompido ou não é um PDF válido.';
  }
  if (name === 'MissingPDFException') {
    return 'Não foi possível localizar os dados do PDF.';
  }
  return 'Não foi possível abrir o PDF. O arquivo pode estar corrompido.';
}

/**
 * Abre um PDF com o PDF.js. O buffer é copiado para que o chamador possa
 * reutilizar o Blob original sem se preocupar com a transferência ao worker.
 */
export async function loadPdfDocument(buffer: ArrayBuffer): Promise<pdfjsLib.PDFDocumentProxy> {
  try {
    const data = new Uint8Array(buffer.slice(0));
    const task = pdfjsLib.getDocument({
      data,
      isEvalSupported: false,
      disableAutoFetch: true,
      disableStream: true,
    });
    return await task.promise;
  } catch (error) {
    throw new ImportError(describePdfError(error), { cause: error });
  }
}

async function renderPdfCover(doc: pdfjsLib.PDFDocumentProxy, report: ProgressReporter): Promise<Blob | null> {
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(480 / base.width, 720 / base.height);
    const viewport = page.getViewport({ scale: Math.max(scale, 0.1) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    report(0.7, 'Gerando capa');
    await page.render({ canvasContext: context, viewport }).promise;
    return await canvasToBlob(canvas, 'image/jpeg', 0.84);
  } catch {
    return null;
  }
}

export async function inspectPdf(
  fileName: string,
  buffer: ArrayBuffer,
  report: ProgressReporter,
): Promise<PreparedBook> {
  report(0.12, 'Abrindo PDF');
  const doc = await loadPdfDocument(buffer);
  try {
    const pageCount = doc.numPages;
    if (!pageCount || pageCount < 1) {
      throw new ImportError('O PDF não contém páginas legíveis.');
    }

    report(0.35, 'Lendo metadados');
    let title = '';
    let author = '';
    try {
      const result = await doc.getMetadata();
      const info = (result.info ?? {}) as Record<string, unknown>;
      const candidateTitle = cleanPdfText(info.Title, 300);
      const candidateAuthor = cleanPdfText(info.Author, 200);
      if (isUsefulTitle(candidateTitle)) title = candidateTitle;
      if (isUsefulAuthor(candidateAuthor)) author = candidateAuthor;
    } catch {
      // Metadados ausentes não impedem a importação.
    }

    const cover = await renderPdfCover(doc, report);
    const metadata: BookMetadata = { pageCount };

    return {
      format: 'pdf',
      title: title || titleFromFileName(fileName),
      author: author || undefined,
      metadata,
      cover,
      storedData: buffer,
      mimeType: PDF_MIME,
      fileName,
      size: buffer.byteLength,
    };
  } finally {
    await doc.destroy().catch(() => undefined);
  }
}
