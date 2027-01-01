import JSZip from 'jszip';
import {
  clearLibrary,
  getBook,
  getCoverBlob,
  getFileBlob,
  getGlobalSettings,
  listAnnotations,
  listBookmarks,
  listBooks,
  listCollections,
  listHighlights,
  listReadingSessions,
  saveAnnotation,
  saveBook,
  saveBookmark,
  saveCollection,
  saveGlobalSettings,
  saveHighlight,
  addReadingSession,
  updateBook,
} from '../../db/database';
import { hasPdfMagic, hasRarMagic, hasZipMagic } from '../../lib/magic';
import { normalizeGlobalSettings, normalizePreferences } from '../../lib/preferences';
import { asBlobPart, clamp } from '../../lib/utils';
import {
  HIGHLIGHT_COLORS,
  type AnnotationRecord,
  type BookFormat,
  type BookMetadata,
  type BookProgress,
  type BookRecord,
  type BookmarkRecord,
  type CollectionRecord,
  type GlobalReaderSettings,
  type HighlightColor,
  type HighlightRecord,
  type ReadingSessionRecord,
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
  /** Dados opcionais adicionados na versão 2 do banco (compatíveis com backups antigos). */
  bookmarks?: BookmarkRecord[];
  highlights?: HighlightRecord[];
  annotations?: AnnotationRecord[];
  collections?: CollectionRecord[];
  sessions?: ReadingSessionRecord[];
  settings?: GlobalReaderSettings;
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
  if (input.favorite === true) book.favorite = true;
  return book;
}

function positiveTimestamp(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function optionalText(value: unknown, maxLength: number): string | undefined {
  const text = limitedString(value, maxLength).trim();
  return text ? text : undefined;
}

function validId(value: unknown): string {
  return typeof value === 'string' && ID_PATTERN.test(value) ? value : '';
}

function normalizeBookmark(input: unknown): BookmarkRecord | null {
  if (!isRecord(input)) return null;
  const id = validId(input.id);
  const bookId = validId(input.bookId);
  if (!id || !bookId) return null;
  const now = Date.now();
  const bookmark: BookmarkRecord = {
    id,
    bookId,
    label: limitedString(input.label, 160).trim() || 'Marcador',
    createdAt: positiveTimestamp(input.createdAt, now),
    percentage: clamp(typeof input.percentage === 'number' && Number.isFinite(input.percentage) ? input.percentage : 0, 0, 1),
  };
  const note = optionalText(input.note, 2000);
  if (note) bookmark.note = note;
  if (typeof input.page === 'number' && Number.isFinite(input.page) && input.page >= 1) {
    bookmark.page = Math.floor(input.page);
  }
  const cfi = optionalText(input.cfi, 4096);
  if (cfi) bookmark.cfi = cfi;
  const chapter = optionalText(input.chapter, 240);
  if (chapter) bookmark.chapter = chapter;
  if (!bookmark.cfi && bookmark.page === undefined) return null;
  return bookmark;
}

function normalizeHighlight(input: unknown): HighlightRecord | null {
  if (!isRecord(input)) return null;
  const id = validId(input.id);
  const bookId = validId(input.bookId);
  if (!id || !bookId) return null;
  const text = limitedString(input.text, 8000).trim();
  if (!text) return null;
  const now = Date.now();
  const color =
    typeof input.color === 'string' && input.color in HIGHLIGHT_COLORS
      ? (input.color as HighlightColor)
      : 'amarelo';
  const createdAt = positiveTimestamp(input.createdAt, now);
  const highlight: HighlightRecord = {
    id,
    bookId,
    text,
    color,
    createdAt,
    updatedAt: positiveTimestamp(input.updatedAt, createdAt),
  };
  const cfi = optionalText(input.cfi, 4096);
  if (cfi) highlight.cfi = cfi;
  if (typeof input.page === 'number' && Number.isFinite(input.page) && input.page >= 1) {
    highlight.page = Math.floor(input.page);
  }
  const chapter = optionalText(input.chapter, 240);
  if (chapter) highlight.chapter = chapter;
  if (!highlight.cfi && highlight.page === undefined) return null;
  return highlight;
}

function normalizeAnnotation(input: unknown): AnnotationRecord | null {
  if (!isRecord(input)) return null;
  const id = validId(input.id);
  const bookId = validId(input.bookId);
  const highlightId = validId(input.highlightId);
  const text = limitedString(input.text, 8000).trim();
  if (!id || !bookId || !highlightId || !text) return null;
  const now = Date.now();
  const createdAt = positiveTimestamp(input.createdAt, now);
  return {
    id,
    bookId,
    highlightId,
    text,
    createdAt,
    updatedAt: positiveTimestamp(input.updatedAt, createdAt),
  };
}

function normalizeSession(input: unknown): ReadingSessionRecord | null {
  if (!isRecord(input)) return null;
  const id = validId(input.id);
  const bookId = validId(input.bookId);
  if (!id || !bookId) return null;
  const startedAt = positiveTimestamp(input.startedAt, 0);
  const endedAt = positiveTimestamp(input.endedAt, 0);
  if (!startedAt || !endedAt || endedAt < startedAt) return null;
  const durationMs =
    typeof input.durationMs === 'number' && Number.isFinite(input.durationMs) && input.durationMs >= 0
      ? Math.min(Math.floor(input.durationMs), 7 * 24 * 60 * 60 * 1000)
      : endedAt - startedAt;
  return { id, bookId, startedAt, endedAt, durationMs };
}

function normalizeCollection(input: unknown): CollectionRecord | null {
  if (!isRecord(input)) return null;
  const id = validId(input.id);
  const name = limitedString(input.name, 80).trim();
  if (!id || !name) return null;
  const rawIds = Array.isArray(input.bookIds) ? input.bookIds : [];
  const bookIds = Array.from(new Set(rawIds.map(validId).filter(Boolean)));
  const now = Date.now();
  const createdAt = positiveTimestamp(input.createdAt, now);
  return {
    id,
    name,
    bookIds,
    createdAt,
    updatedAt: positiveTimestamp(input.updatedAt, createdAt),
  };
}

function normalizeList<T>(input: unknown, normalizer: (value: unknown) => T | null): T[] {
  if (!Array.isArray(input)) return [];
  const result: T[] = [];
  for (const item of input) {
    const normalized = normalizer(item);
    if (normalized) result.push(normalized);
  }
  return result;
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
  const manifest: BackupManifest = {
    app: 'estante',
    version: raw.version,
    kind: raw.kind,
    exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : new Date().toISOString(),
    books: raw.books as BookRecord[],
  };
  if (Array.isArray(raw.bookmarks)) manifest.bookmarks = normalizeList(raw.bookmarks, normalizeBookmark);
  if (Array.isArray(raw.highlights)) manifest.highlights = normalizeList(raw.highlights, normalizeHighlight);
  if (Array.isArray(raw.annotations)) manifest.annotations = normalizeList(raw.annotations, normalizeAnnotation);
  if (Array.isArray(raw.sessions)) manifest.sessions = normalizeList(raw.sessions, normalizeSession);
  if (Array.isArray(raw.collections)) manifest.collections = normalizeList(raw.collections, normalizeCollection);
  if (isRecord(raw.settings)) manifest.settings = normalizeGlobalSettings(raw.settings);
  return manifest;
}

export async function buildFullBackup(
  onProgress?: (fraction: number, stage: string) => void,
): Promise<BackupResult> {
  const books = await listBooks();
  const zip = new JSZip();
  const included: BookRecord[] = [];
  let missingFiles = 0;
  const bookmarks: BookmarkRecord[] = [];
  const highlights: HighlightRecord[] = [];
  const annotations: AnnotationRecord[] = [];
  const sessions: ReadingSessionRecord[] = [];

  for (let index = 0; index < books.length; index += 1) {
    const book = books[index];
    onProgress?.((index / Math.max(books.length, 1)) * 0.85, `Compactando ${book.title}`);
    const file = await getFileBlob(book.id);
    if (!file) {
      missingFiles += 1;
      continue;
    }
    bookmarks.push(...(await listBookmarks(book.id)));
    highlights.push(...(await listHighlights(book.id)));
    annotations.push(...(await listAnnotations(book.id)));
    sessions.push(...(await listReadingSessions(book.id)));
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

  const collections = await listCollections();
  const knownIds = new Set(included.map((book) => book.id));
  const manifest: BackupManifest = {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    kind: 'full',
    exportedAt: new Date().toISOString(),
    books: included,
    bookmarks,
    highlights,
    annotations,
    collections: collections.map((collection) => ({
      ...collection,
      bookIds: collection.bookIds.filter((id) => knownIds.has(id)),
    })),
    sessions,
    settings: await getGlobalSettings(),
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
  // Restaura dados vinculados aos livros (marcadores, destaques, notas, sessões e coleções).
  const existingBookIds = new Set<string>();
  for (const rawBook of manifest.books) {
    const id = isRecord(rawBook) ? validId(rawBook.id) : '';
    if (id && (await getBook(id))) existingBookIds.add(id);
  }

  onProgress?.(0.96, 'Restaurando anotações e coleções');
  const restoredHighlightIds = new Set<string>();
  for (const bookmark of manifest.bookmarks ?? []) {
    if (!existingBookIds.has(bookmark.bookId)) continue;
    try {
      await saveBookmark(bookmark);
    } catch {
      summary.errors.push(`Marcador "${bookmark.label}" não pôde ser restaurado.`);
    }
  }
  for (const highlight of manifest.highlights ?? []) {
    if (!existingBookIds.has(highlight.bookId)) continue;
    try {
      await saveHighlight(highlight);
      restoredHighlightIds.add(highlight.id);
    } catch {
      summary.errors.push('Um destaque não pôde ser restaurado.');
    }
  }
  for (const annotation of manifest.annotations ?? []) {
    if (!existingBookIds.has(annotation.bookId) || !restoredHighlightIds.has(annotation.highlightId)) continue;
    try {
      await saveAnnotation(annotation);
    } catch {
      summary.errors.push('Uma anotação não pôde ser restaurada.');
    }
  }
  for (const session of manifest.sessions ?? []) {
    if (!existingBookIds.has(session.bookId)) continue;
    try {
      await addReadingSession(session);
    } catch {
      summary.errors.push('Uma sessão de leitura não pôde ser restaurada.');
    }
  }
  if (manifest.collections) {
    const existingCollections = await listCollections();
    const byId = new Map(existingCollections.map((collection) => [collection.id, collection]));
    for (const collection of manifest.collections) {
      const bookIds = collection.bookIds.filter((id) => existingBookIds.has(id));
      const existing = byId.get(collection.id);
      try {
        if (mode === 'merge' && existing) {
          await saveCollection({
            ...existing,
            bookIds: Array.from(new Set([...existing.bookIds, ...bookIds])),
            updatedAt: Math.max(existing.updatedAt, collection.updatedAt),
          });
        } else {
          await saveCollection({ ...collection, bookIds });
        }
      } catch {
        summary.errors.push(`A coleção "${collection.name}" não pôde ser restaurada.`);
      }
    }
  }
  if (mode === 'replace' && manifest.settings) {
    try {
      await saveGlobalSettings(manifest.settings);
    } catch {
      summary.errors.push('As configurações globais do leitor não puderam ser restauradas.');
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
      favorite: book.favorite ?? existing.favorite,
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
