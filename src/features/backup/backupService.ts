import JSZip from 'jszip';
import {
  clearLibrary,
  getBook,
  getCoverBlob,
  getFileBlob,
  listBooks,
  saveBook,
  updateBook,
} from '../../db/database';
import { hasPdfMagic, hasRarMagic, hasZipMagic } from '../../lib/magic';
import { normalizePreferences } from '../../lib/preferences';
import { asBlobPart, clamp } from '../../lib/utils';
import type {
  BookFormat,
  BookMetadata,
  BookProgress,
  BookRecord,
} from '../../types';
import { openCbzArchive } from '../comic/archive';
import { sanitizeEpubBlob } from '../import/epub';
import { ImportError } from '../import/errors';

export const BACKUP_APP = 'estante';
export const BACKUP_VERSION = 1;

export interface BackupManifest {
  app: 'estante';
  version: number;
  kind: 'full' | 'progress';
  exportedAt: string;
  books: BookRecord[];
}

export interface BackupResult {
  blob: Blob;
  fileName: string;
  bookCount: number;
  missingFiles: number;
}

export type RestoreMode = 'merge' | 'replace';

export interface RestoreSummary {
  kind: 'full' | 'progress';
  mode: RestoreMode;
  restored: number;
  skipped: number;
  errors: string[];
  books: BookRecord[];
}

const VALID_FORMATS: BookFormat[] = ['pdf', 'epub', 'cbz', 'cbr'];
const ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;
const MIME_BY_FORMAT: Record<BookFormat, string> = {
  pdf: 'application/pdf',
  epub: 'application/epub+zip',
  cbz: 'application/vnd.comicbook+zip',
  cbr: 'application/vnd.comicbook-rar',
};
const EXT_BY_FORMAT: Record<BookFormat, string> = {
  pdf: 'pdf',
  epub: 'epub',
  cbz: 'cbz',
  cbr: 'cbr',
};

function dateStamp(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function limitedString(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, maxLength);
}

function normalizeProgress(input: unknown): BookProgress {
  if (!isRecord(input)) return { percentage: 0 };
  const rawPercentage = typeof input.percentage === 'number' && Number.isFinite(input.percentage) ? input.percentage : 0;
  const progress: BookProgress = { percentage: clamp(rawPercentage, 0, 1) };
  if (typeof input.currentPage === 'number' && Number.isFinite(input.currentPage) && input.currentPage >= 1) {
    progress.currentPage = Math.floor(input.currentPage);
  }
  if (typeof input.totalPages === 'number' && Number.isFinite(input.totalPages) && input.totalPages >= 1) {
    progress.totalPages = Math.floor(input.totalPages);
  }
  if (typeof input.cfi === 'string' && input.cfi.length > 0 && input.cfi.length < 4096) {
    progress.cfi = input.cfi;
  }
  if (typeof input.location === 'number' && Number.isFinite(input.location) && input.location >= 0) {
    progress.location = Math.floor(input.location);
  }
  if (typeof input.updatedAt === 'number' && Number.isFinite(input.updatedAt) && input.updatedAt > 0) {
    progress.updatedAt = Math.floor(input.updatedAt);
  }
  return progress;
}

function normalizeMetadata(input: unknown): BookMetadata {
  if (!isRecord(input)) return {};
  const metadata: BookMetadata = {};
  if (typeof input.pageCount === 'number' && Number.isFinite(input.pageCount) && input.pageCount > 0) {
    metadata.pageCount = Math.floor(input.pageCount);
  }
  if (typeof input.chapterCount === 'number' && Number.isFinite(input.chapterCount) && input.chapterCount > 0) {
    metadata.chapterCount = Math.floor(input.chapterCount);
  }
  const language = limitedString(input.language, 40);
  if (language) metadata.language = language;
  const publisher = limitedString(input.publisher, 160);
  if (publisher) metadata.publisher = publisher;
  const description = limitedString(input.description, 1200);
  if (description) metadata.description = description;
  return metadata;
}

/** Valida e normaliza um registro vindo de um backup não confiável. */
function normalizeBackupBook(input: unknown): BookRecord {
  if (!isRecord(input)) throw new Error('Registro de livro inválido.');
  const id = typeof input.id === 'string' ? input.id : '';
  if (!ID_PATTERN.test(id)) throw new Error('Identificador de livro inválido.');
  const format = input.format as BookFormat;
  if (!VALID_FORMATS.includes(format)) throw new Error('Formato de livro não suportado no backup.');
  const title = limitedString(input.title, 300).trim() || 'Livro sem título';
  const fileName = limitedString(input.fileName, 260).trim() || `livro.${EXT_BY_FORMAT[format]}`;
  const author = limitedString(input.author, 200).trim();
  const addedAt =
    typeof input.addedAt === 'number' && Number.isFinite(input.addedAt) && input.addedAt > 0
      ? Math.floor(input.addedAt)
      : Date.now();
  const lastOpenedAt =
    typeof input.lastOpenedAt === 'number' && Number.isFinite(input.lastOpenedAt) && input.lastOpenedAt > 0
      ? Math.floor(input.lastOpenedAt)
      : undefined;

  const book: BookRecord = {
    id,
    title,
    format,
    fileName,
    mimeType: MIME_BY_FORMAT[format],
    size: typeof input.size === 'number' && Number.isFinite(input.size) && input.size >= 0 ? Math.floor(input.size) : 0,
    addedAt,
    hasCover: false,
    metadata: normalizeMetadata(input.metadata),
    progress: normalizeProgress(input.progress),
    preferences: normalizePreferences(input.preferences),
  };
  if (author) book.author = author;
  if (lastOpenedAt) book.lastOpenedAt = lastOpenedAt;
  return book;
}

function parseManifest(raw: unknown, expectedKind?: 'full' | 'progress'): BackupManifest {
  if (!isRecord(raw)) throw new ImportError('O arquivo não contém um backup válido do Estante.');
  if (raw.app !== BACKUP_APP) throw new ImportError('Este arquivo não foi criado pelo aplicativo Estante.');
  if (typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version < 1) {
    throw new ImportError('O backup possui uma versão inválida.');
  }
  if (raw.version > BACKUP_VERSION) {
    throw new ImportError('Este backup foi criado por uma versão mais recente do Estante e não pode ser restaurado aqui.');
  }
  if (raw.kind !== 'full' && raw.kind !== 'progress') {
    throw new ImportError('Tipo de backup desconhecido.');
  }
  if (expectedKind && raw.kind !== expectedKind) {
    throw new ImportError('O conteúdo do backup não corresponde ao formato esperado.');
  }
  if (!Array.isArray(raw.books)) throw new ImportError('O backup não contém a lista de livros.');
  return {
    app: 'estante',
    version: raw.version,
    kind: raw.kind,
    exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : new Date().toISOString(),
    books: raw.books as BookRecord[],
  };
}

export async function buildFullBackup(
  onProgress?: (fraction: number, stage: string) => void,
): Promise<BackupResult> {
  const books = await listBooks();
  const zip = new JSZip();
  const included: BookRecord[] = [];
  let missingFiles = 0;

  for (let index = 0; index < books.length; index += 1) {
    const book = books[index];
    onProgress?.((index / Math.max(books.length, 1)) * 0.85, `Compactando ${book.title}`);
    const file = await getFileBlob(book.id);
    if (!file) {
      missingFiles += 1;
      continue;
    }
    const extension = EXT_BY_FORMAT[book.format];
    zip.file(`files/${book.id}.${extension}`, file, { compression: 'STORE', binary: true });
    const cover = await getCoverBlob(book.id);
    if (cover) {
      zip.file(`covers/${book.id}.jpg`, cover, { compression: 'STORE', binary: true });
    }
    const record: BookRecord = {
      ...book,
      size: file.size,
      hasCover: Boolean(cover),
      coverMimeType: cover ? 'image/jpeg' : undefined,
    };
    included.push(record);
  }

  const manifest: BackupManifest = {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    kind: 'full',
    exportedAt: new Date().toISOString(),
    books: included,
  };
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));

  onProgress?.(0.92, 'Gerando arquivo de backup');
  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/zip',
    compression: 'STORE',
  });
  onProgress?.(1, 'Backup pronto');
  return {
    blob,
    fileName: `estante-backup-${dateStamp()}.zip`,
    bookCount: included.length,
    missingFiles,
  };
}

export async function buildProgressBackup(): Promise<BackupResult> {
  const books = await listBooks();
  const manifest: BackupManifest = {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    kind: 'progress',
    exportedAt: new Date().toISOString(),
    books,
  };
  const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
  return {
    blob,
    fileName: `estante-progresso-${dateStamp()}.json`,
    bookCount: books.length,
    missingFiles: 0,
  };
}

async function validateFileMagic(format: BookFormat, blob: Blob): Promise<Blob> {
  if (format === 'epub') {
    return sanitizeEpubBlob(blob);
  }
  const head = new Uint8Array(await blob.slice(0, 1024).arrayBuffer());
  if (format === 'cbz') {
    if (!hasZipMagic(head)) {
      throw new ImportError('O arquivo interno de "CBZ" está corrompido ou não corresponde ao formato.');
    }
    // Vai além da assinatura: confirma que o ZIP abre e contém imagens de página.
    const archive = await openCbzArchive(await blob.arrayBuffer());
    archive.dispose();
    return new Blob([blob], { type: MIME_BY_FORMAT[format] });
  }
  const valid = format === 'pdf' ? hasPdfMagic(head) : hasRarMagic(head);
  if (!valid) {
    throw new ImportError(`O arquivo interno de "${format.toUpperCase()}" está corrompido ou não corresponde ao formato.`);
  }
  return new Blob([blob], { type: MIME_BY_FORMAT[format] });
}

async function restoreFull(
  files: JSZip,
  manifest: BackupManifest,
  mode: RestoreMode,
  onProgress?: (fraction: number, stage: string) => void,
): Promise<RestoreSummary> {
  const summary: RestoreSummary = {
    kind: 'full',
    mode,
    restored: 0,
    skipped: 0,
    errors: [],
    books: [],
  };

  // Valida a estrutura antes de qualquer exclusão irreversível.
  for (const rawBook of manifest.books) {
    try {
      const book = normalizeBackupBook(rawBook);
      const path = `files/${book.id}.${EXT_BY_FORMAT[book.format]}`;
      if (!files.file(path)) {
        throw new ImportError('Arquivo do livro ausente no backup.');
      }
    } catch (error) {
      summary.errors.push(
        `Livro inválido no backup: ${error instanceof Error ? error.message : 'registro corrompido'}`,
      );
    }
  }
  if (manifest.books.length > 0 && summary.errors.length === manifest.books.length) {
    throw new ImportError('Nenhum livro válido foi encontrado neste backup.');
  }

  if (mode === 'replace') {
    await clearLibrary();
  }

  for (let index = 0; index < manifest.books.length; index += 1) {
    const rawBook = manifest.books[index];
    onProgress?.(0.05 + (index / Math.max(manifest.books.length, 1)) * 0.9, 'Restaurando livros');
    let book: BookRecord;
    try {
      book = normalizeBackupBook(rawBook);
    } catch {
      summary.skipped += 1;
      continue;
    }
    try {
      if (mode === 'merge' && (await getBook(book.id))) {
        summary.skipped += 1;
        continue;
      }
      const path = `files/${book.id}.${EXT_BY_FORMAT[book.format]}`;
      const entry = files.file(path);
      if (!entry) {
        summary.skipped += 1;
        summary.errors.push(`"${book.title}": arquivo ausente no backup.`);
        continue;
      }
      const bytes = await entry.async('uint8array');
      const rawBlob = new Blob([asBlobPart(bytes)], { type: MIME_BY_FORMAT[book.format] });
      const fileBlob = await validateFileMagic(book.format, rawBlob);

      let cover: Blob | null = null;
      const coverEntry = files.file(`covers/${book.id}.jpg`);
      if (coverEntry) {
        try {
          const coverBytes = await coverEntry.async('uint8array');
          if (coverBytes.byteLength > 0 && coverBytes.byteLength <= 6 * 1024 * 1024) {
            cover = new Blob([asBlobPart(coverBytes)], { type: 'image/jpeg' });
          }
        } catch {
          cover = null;
        }
      }
      const finalBook: BookRecord = {
        ...book,
        size: fileBlob.size,
        hasCover: Boolean(cover),
        coverMimeType: cover ? 'image/jpeg' : undefined,
      };
      await saveBook(finalBook, fileBlob, cover);
      summary.restored += 1;
      summary.books.push(finalBook);
    } catch (error) {
      summary.skipped += 1;
      summary.errors.push(`"${book.title}": ${error instanceof Error ? error.message : 'falha ao restaurar'}`);
    }
  }
  onProgress?.(1, 'Restauração concluída');
  return summary;
}

async function restoreProgressOnly(
  manifest: BackupManifest,
  onProgress?: (fraction: number, stage: string) => void,
): Promise<RestoreSummary> {
  const summary: RestoreSummary = {
    kind: 'progress',
    mode: 'merge',
    restored: 0,
    skipped: 0,
    errors: [],
    books: [],
  };
  for (let index = 0; index < manifest.books.length; index += 1) {
    onProgress?.(index / Math.max(manifest.books.length, 1), 'Aplicando progresso');
    let book: BookRecord;
    try {
      book = normalizeBackupBook(manifest.books[index]);
    } catch (error) {
      summary.skipped += 1;
      summary.errors.push(error instanceof Error ? error.message : 'Registro inválido.');
      continue;
    }
    const existing = await getBook(book.id);
    if (!existing) {
      summary.skipped += 1;
      continue;
    }
    const updated = await updateBook(book.id, {
      progress: book.progress,
      preferences: book.preferences,
      lastOpenedAt: book.lastOpenedAt,
    });
    if (updated) {
      summary.restored += 1;
      summary.books.push(updated);
    } else {
      summary.skipped += 1;
    }
  }
  onProgress?.(1, 'Progresso restaurado');
  return summary;
}

export async function restoreBackup(
  file: File,
  mode: RestoreMode,
  onProgress?: (fraction: number, stage: string) => void,
): Promise<RestoreSummary> {
  if (file.size === 0) throw new ImportError('O arquivo de backup está vazio.');
  if (file.size > 4 * 1024 * 1024 * 1024) {
    throw new ImportError('O arquivo de backup é grande demais para ser restaurado neste dispositivo.');
  }
  onProgress?.(0.02, 'Lendo backup');
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 8));

  if (hasZipMagic(bytes)) {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(buffer);
    } catch {
      throw new ImportError('O backup está corrompido ou não é um arquivo ZIP válido.');
    }
    const manifestEntry = zip.file('manifest.json');
    if (!manifestEntry) throw new ImportError('O backup não contém o manifesto do Estante.');
    let rawManifest: unknown;
    try {
      rawManifest = JSON.parse(await manifestEntry.async('string'));
    } catch {
      throw new ImportError('O manifesto do backup está corrompido.');
    }
    const manifest = parseManifest(rawManifest, 'full');
    return restoreFull(zip, manifest, mode, onProgress);
  }

  let rawManifest: unknown;
  try {
    const text = new TextDecoder().decode(buffer);
    rawManifest = JSON.parse(text);
  } catch {
    throw new ImportError(
      'Arquivo não reconhecido. Selecione um backup .zip completo ou um backup de progresso .json do Estante.',
    );
  }
  const manifest = parseManifest(rawManifest, 'progress');
  return restoreProgressOnly(manifest, onProgress);
}

/** Usado apenas pela interface para pré-visualizar o backup antes de confirmar. */
export async function inspectBackupFile(file: File): Promise<{ kind: 'full' | 'progress'; bookCount: number }> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 8));
  if (hasZipMagic(bytes)) {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(buffer);
    } catch {
      throw new ImportError('O backup está corrompido ou não é um arquivo ZIP válido.');
    }
    const manifestEntry = zip.file('manifest.json');
    if (!manifestEntry) throw new ImportError('O backup não contém o manifesto do Estante.');
    let raw: unknown;
    try {
      raw = JSON.parse(await manifestEntry.async('string'));
    } catch {
      throw new ImportError('O manifesto do backup está corrompido.');
    }
    const manifest = parseManifest(raw, 'full');
    return { kind: 'full', bookCount: manifest.books.length };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(buffer));
  } catch {
    throw new ImportError('Selecione um backup .zip completo ou um backup de progresso .json do Estante.');
  }
  const manifest = parseManifest(raw, 'progress');
  return { kind: 'progress', bookCount: manifest.books.length };
}
