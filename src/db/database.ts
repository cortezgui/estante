import { openDB, deleteDB, type DBSchema, type IDBPDatabase } from 'idb';
import { blobToArrayBuffer } from '../lib/utils';
import type { BookPreferences, BookProgress, BookRecord } from '../types';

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
}

export const DB_NAME = 'estante-db';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<EstanteDB>> | null = null;

export function getDatabase(): Promise<IDBPDatabase<EstanteDB>> {
  if (!dbPromise) {
    dbPromise = openDB<EstanteDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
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
  await store.put(next);
  await tx.done;
  return next;
}

export async function resetBookProgress(id: string): Promise<BookRecord | undefined> {
  return updateBook(id, { progress: { percentage: 0 }, preferences: undefined });
}

export async function deleteBook(id: string): Promise<void> {
  const db = await getDatabase();
  const tx = db.transaction(['books', 'files', 'covers'], 'readwrite');
  await Promise.all([
    tx.objectStore('books').delete(id),
    tx.objectStore('files').delete(id),
    tx.objectStore('covers').delete(id),
  ]);
  await tx.done;
}

export async function clearLibrary(): Promise<void> {
  const db = await getDatabase();
  const tx = db.transaction(['books', 'files', 'covers'], 'readwrite');
  await Promise.all([
    tx.objectStore('books').clear(),
    tx.objectStore('files').clear(),
    tx.objectStore('covers').clear(),
  ]);
  await tx.done;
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
