import { openDB, deleteDB, type DBSchema, type IDBPDatabase } from 'idb';
import { blobToArrayBuffer } from '../lib/utils';
import { defaultGlobalSettings, normalizeGlobalSettings } from '../lib/preferences';
import type {
  AnnotationRecord,
  BookPreferences,
  BookProgress,
  BookRecord,
  BookmarkRecord,
  CollectionRecord,
  GlobalReaderSettings,
  HighlightRecord,
  ReadingSessionRecord,
} from '../types';

/**
 * Arquivos e capas são guardados como ArrayBuffer em vez de Blob: o WebKit
 * (Safari) falha ao gravar Blob no IndexedDB em algumas versões e builds
 * ("Error preparing Blob/File data to be stored in object store"), enquanto
 * ArrayBuffer funciona em todos os navegadores suportados.
 */
export interface StoredBinary {
  buffer: ArrayBuffer;
  type: string;
}

interface EstanteDB extends DBSchema {
  books: {
    key: string;
    value: BookRecord;
    indexes: { 'by-added': number };
  };
  files: {
    key: string;
    value: StoredBinary;
  };
  covers: {
    key: string;
    value: StoredBinary;
  };
  bookmarks: {
    key: string;
    value: BookmarkRecord;
    indexes: { 'by-book': string };
  };
  highlights: {
    key: string;
    value: HighlightRecord;
    indexes: { 'by-book': string };
  };
  annotations: {
    key: string;
    value: AnnotationRecord;
    indexes: { 'by-book': string; 'by-highlight': string };
  };
  sessions: {
    key: string;
    value: ReadingSessionRecord;
    indexes: { 'by-book': string };
  };
  collections: {
    key: string;
    value: CollectionRecord;
  };
  settings: {
    key: string;
    value: GlobalReaderSettings;
  };
}

export const DB_NAME = 'estante-db';
const DB_VERSION = 2;

let dbPromise: Promise<IDBPDatabase<EstanteDB>> | null = null;

export function getDatabase(): Promise<IDBPDatabase<EstanteDB>> {
  if (!dbPromise) {
    dbPromise = openDB<EstanteDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        // v1 — biblioteca, arquivos e capas. Nunca recriar se já existirem.
        if (!db.objectStoreNames.contains('books')) {
          const books = db.createObjectStore('books', { keyPath: 'id' });
          books.createIndex('by-added', 'addedAt');
        }
        if (!db.objectStoreNames.contains('files')) {
          db.createObjectStore('files');
        }
        if (!db.objectStoreNames.contains('covers')) {
          db.createObjectStore('covers');
        }
        // v2 — leitura avançada. A atualização é apenas aditiva: os dados da
        // biblioteca e das preferências existentes permanecem intactos.
        if (!db.objectStoreNames.contains('bookmarks')) {
          const store = db.createObjectStore('bookmarks', { keyPath: 'id' });
          store.createIndex('by-book', 'bookId');
        }
        if (!db.objectStoreNames.contains('highlights')) {
          const store = db.createObjectStore('highlights', { keyPath: 'id' });
          store.createIndex('by-book', 'bookId');
        }
        if (!db.objectStoreNames.contains('annotations')) {
          const store = db.createObjectStore('annotations', { keyPath: 'id' });
          store.createIndex('by-book', 'bookId');
          store.createIndex('by-highlight', 'highlightId');
        }
        if (!db.objectStoreNames.contains('sessions')) {
          const store = db.createObjectStore('sessions', { keyPath: 'id' });
          store.createIndex('by-book', 'bookId');
        }
        if (!db.objectStoreNames.contains('collections')) {
          db.createObjectStore('collections', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings');
        }
      },
      blocked() {
        console.warn('O banco local está bloqueado por outra aba do Estante.');
      },
      terminated() {
        dbPromise = null;
      },
    }).catch((error) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

export async function listBooks(): Promise<BookRecord[]> {
  const db = await getDatabase();
  const books = await db.getAll('books');
  return books.sort((a, b) => b.addedAt - a.addedAt);
}

export async function getBook(id: string): Promise<BookRecord | undefined> {
  const db = await getDatabase();
  return db.get('books', id);
}

function storedToBlob(stored: StoredBinary | Blob | undefined): Blob | undefined {
  if (!stored) return undefined;
  if (stored instanceof Blob) return stored;
  return new Blob([stored.buffer], { type: stored.type || 'application/octet-stream' });
}

export async function getFileBlob(id: string): Promise<Blob | undefined> {
  const db = await getDatabase();
  return storedToBlob(await db.get('files', id));
}

export async function getCoverBlob(id: string): Promise<Blob | undefined> {
  const db = await getDatabase();
  return storedToBlob(await db.get('covers', id));
}

/** `instanceof` falha entre realms (iframe, worker, testes); o toString é universal. */
function isArrayBuffer(value: unknown): value is ArrayBuffer {
  return Object.prototype.toString.call(value) === '[object ArrayBuffer]';
}

async function toStoredBinary(value: Blob): Promise<StoredBinary> {
  return {
    buffer: await blobToArrayBuffer(value),
    type: value.type || 'application/octet-stream',
  };
}

/**
 * Salva o registro e os binários numa única transação. O arquivo pode ser
 * passado como ArrayBuffer (caminho da importação, sem cópias extras) ou Blob.
 */
export async function saveBook(
  book: BookRecord,
  file: ArrayBuffer | Blob,
  cover?: Blob | null,
): Promise<void> {
  const db = await getDatabase();
  const fileData: StoredBinary = isArrayBuffer(file)
    ? { buffer: file, type: book.mimeType || 'application/octet-stream' }
    : await toStoredBinary(file);
  const coverData = cover ? await toStoredBinary(cover) : null;
  const tx = db.transaction(['books', 'files', 'covers'], 'readwrite');
  await tx.objectStore('books').put(book);
  await tx.objectStore('files').put(fileData, book.id);
  if (coverData) {
    await tx.objectStore('covers').put(coverData, book.id);
  } else {
    await tx.objectStore('covers').delete(book.id);
  }
  await tx.done;
}

export interface BookPatch {
  progress?: BookProgress;
  preferences?: BookPreferences;
  lastOpenedAt?: number;
  title?: string;
  author?: string;
  favorite?: boolean;
}

export async function updateBook(id: string, patch: BookPatch): Promise<BookRecord | undefined> {
  const db = await getDatabase();
  const tx = db.transaction('books', 'readwrite');
  const store = tx.objectStore('books');
  const current = await store.get(id);
  if (!current) {
    await tx.done;
    return undefined;
  }
  const next: BookRecord = { ...current };
  if (patch.progress !== undefined) next.progress = patch.progress;
  if (patch.preferences !== undefined) next.preferences = patch.preferences;
  if (patch.lastOpenedAt !== undefined) next.lastOpenedAt = Math.max(current.lastOpenedAt ?? 0, patch.lastOpenedAt);
  if (patch.title !== undefined) next.title = patch.title;
  if (patch.author !== undefined) next.author = patch.author;
  if (patch.favorite !== undefined) next.favorite = patch.favorite;
  await store.put(next);
  await tx.done;
  return next;
}

export async function resetBookProgress(id: string): Promise<BookRecord | undefined> {
  return updateBook(id, { progress: { percentage: 0 }, preferences: undefined });
}

export async function deleteBook(id: string): Promise<void> {
  const db = await getDatabase();
  const stores = [
    'books',
    'files',
    'covers',
    'bookmarks',
    'highlights',
    'annotations',
    'sessions',
    'collections',
  ] as const;
  const tx = db.transaction(stores, 'readwrite');
  await tx.objectStore('books').delete(id);
  await tx.objectStore('files').delete(id);
  await tx.objectStore('covers').delete(id);
  for (const storeName of ['bookmarks', 'highlights', 'annotations', 'sessions'] as const) {
    const records = await tx.objectStore(storeName).index('by-book').getAll(id);
    await Promise.all(records.map((record) => tx.objectStore(storeName).delete(record.id)));
  }
  // Remove o livro das coleções sem apagar as coleções.
  const collections = await tx.objectStore('collections').getAll();
  await Promise.all(
    collections
      .filter((collection) => collection.bookIds.includes(id))
      .map((collection) =>
        tx.objectStore('collections').put(
          {
            ...collection,
            bookIds: collection.bookIds.filter((bookId) => bookId !== id),
            updatedAt: Date.now(),
          },
          collection.id,
        ),
      ),
  );
  await tx.done;
}

export async function clearLibrary(): Promise<void> {
  const db = await getDatabase();
  const stores = [
    'books',
    'files',
    'covers',
    'bookmarks',
    'highlights',
    'annotations',
    'sessions',
    'collections',
  ] as const;
  const tx = db.transaction(stores, 'readwrite');
  await Promise.all(stores.map((storeName) => tx.objectStore(storeName).clear()));
  await tx.done;
}

// ---------------------------------------------------------------------------
// Marcadores, destaques, anotações, sessões, coleções e preferências globais
// ---------------------------------------------------------------------------

export async function listBookmarks(bookId: string): Promise<BookmarkRecord[]> {
  const db = await getDatabase();
  const items = await db.getAllFromIndex('bookmarks', 'by-book', bookId);
  return items.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveBookmark(bookmark: BookmarkRecord): Promise<void> {
  const db = await getDatabase();
  await db.put('bookmarks', bookmark);
}

export async function deleteBookmark(id: string): Promise<void> {
  const db = await getDatabase();
  await db.delete('bookmarks', id);
}

export async function listHighlights(bookId: string): Promise<HighlightRecord[]> {
  const db = await getDatabase();
  const items = await db.getAllFromIndex('highlights', 'by-book', bookId);
  return items.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveHighlight(highlight: HighlightRecord): Promise<void> {
  const db = await getDatabase();
  await db.put('highlights', highlight);
}

export async function deleteHighlight(id: string): Promise<void> {
  const db = await getDatabase();
  const tx = db.transaction(['highlights', 'annotations'], 'readwrite');
  await tx.objectStore('highlights').delete(id);
  const notes = await tx.objectStore('annotations').index('by-highlight').getAll(id);
  await Promise.all(notes.map((note) => tx.objectStore('annotations').delete(note.id)));
  await tx.done;
}

export async function listAnnotations(bookId: string): Promise<AnnotationRecord[]> {
  const db = await getDatabase();
  const items = await db.getAllFromIndex('annotations', 'by-book', bookId);
  return items.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveAnnotation(annotation: AnnotationRecord): Promise<void> {
  const db = await getDatabase();
  await db.put('annotations', annotation);
}

export async function deleteAnnotation(id: string): Promise<void> {
  const db = await getDatabase();
  await db.delete('annotations', id);
}

export async function listReadingSessions(bookId: string): Promise<ReadingSessionRecord[]> {
  const db = await getDatabase();
  const items = await db.getAllFromIndex('sessions', 'by-book', bookId);
  return items.sort((a, b) => b.startedAt - a.startedAt);
}

export async function addReadingSession(session: ReadingSessionRecord): Promise<void> {
  const db = await getDatabase();
  await db.put('sessions', session);
}

export async function listCollections(): Promise<CollectionRecord[]> {
  const db = await getDatabase();
  const items = await db.getAll('collections');
  return items.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

export async function saveCollection(collection: CollectionRecord): Promise<void> {
  const db = await getDatabase();
  await db.put('collections', collection);
}

export async function deleteCollection(id: string): Promise<void> {
  const db = await getDatabase();
  await db.delete('collections', id);
}

export async function getGlobalSettings(): Promise<GlobalReaderSettings> {
  try {
    const db = await getDatabase();
    const stored = await db.get('settings', 'global');
    return stored ? normalizeGlobalSettings(stored) : defaultGlobalSettings();
  } catch {
    return defaultGlobalSettings();
  }
}

export async function saveGlobalSettings(settings: GlobalReaderSettings): Promise<GlobalReaderSettings> {
  const normalized = normalizeGlobalSettings(settings);
  const db = await getDatabase();
  await db.put('settings', normalized, 'global');
  return normalized;
}

export async function closeDatabase(): Promise<void> {
  if (!dbPromise) return;
  const db = await dbPromise.catch(() => null);
  db?.close();
  dbPromise = null;
}

/** Usado apenas em testes para começar de um banco limpo. */
export async function deleteDatabaseForTests(): Promise<void> {
  await closeDatabase();
  await deleteDB(DB_NAME);
}

export interface StorageInfo {
  supported: boolean;
  usage: number;
  quota: number;
  /** 0–1; null quando o navegador não informa. */
  usageRatio: number | null;
  persisted: boolean;
  persistenceSupported: boolean;
}

export async function getStorageInfo(): Promise<StorageInfo> {
  const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
  let usage = 0;
  let quota = 0;
  let supported = false;
  if (storage?.estimate) {
    try {
      const estimate = await storage.estimate();
      usage = estimate.usage ?? 0;
      quota = estimate.quota ?? 0;
      supported = quota > 0;
    } catch {
      supported = false;
    }
  }
  let persisted = false;
  try {
    persisted = Boolean(storage?.persisted && (await storage.persisted()));
  } catch {
    persisted = false;
  }
  return {
    supported,
    usage,
    quota,
    usageRatio: quota > 0 ? Math.min(1, usage / quota) : null,
    persisted,
    persistenceSupported: Boolean(storage?.persist),
  };
}

export async function requestPersistentStorage(): Promise<boolean> {
  const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
  if (!storage?.persist) return false;
  try {
    if (await storage.persisted()) return true;
    return await storage.persist();
  } catch {
    return false;
  }
}
