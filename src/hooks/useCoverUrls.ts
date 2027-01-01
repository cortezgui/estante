import { useEffect, useRef, useState } from 'react';
import { getCoverBlob } from '../db/database';
import type { BookRecord } from '../types';

/**
 * Carrega as capas do IndexedDB sob demanda e mantém URLs de objeto válidas
 * enquanto os livros existirem. `revision` força recarga após restaurações.
 */
export function useCoverUrls(books: BookRecord[], revision: number): Record<string, string> {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const urlsRef = useRef<Record<string, string>>({});
  const attemptedRef = useRef<Set<string>>(new Set());
  const generationRef = useRef(0);
  const booksRef = useRef(books);
  const revisionRef = useRef(revision);
  booksRef.current = books;

  useEffect(() => {
    let changed = false;
    if (revisionRef.current !== revision) {
      generationRef.current += 1;
      for (const url of Object.values(urlsRef.current)) URL.revokeObjectURL(url);
      urlsRef.current = {};
      attemptedRef.current = new Set();
      revisionRef.current = revision;
      changed = true;
    }
    const generation = generationRef.current;

    const activeIds = new Set(books.map((book) => book.id));
    for (const [id, url] of Object.entries(urlsRef.current)) {
      if (!activeIds.has(id)) {
        URL.revokeObjectURL(url);
        delete urlsRef.current[id];
        changed = true;
      }
    }
    for (const id of Array.from(attemptedRef.current)) {
      if (!activeIds.has(id)) attemptedRef.current.delete(id);
    }
    if (changed) setUrls({ ...urlsRef.current });

    const missing = books.filter(
      (book) => book.hasCover && !urlsRef.current[book.id] && !attemptedRef.current.has(book.id),
    );
    if (missing.length === 0) return;

    void (async () => {
      for (const book of missing) {
        if (generationRef.current !== generation) return;
        attemptedRef.current.add(book.id);
        try {
          const blob = await getCoverBlob(book.id);
          if (generationRef.current !== generation) return;
          if (!blob) {
            attemptedRef.current.delete(book.id);
            continue;
          }
          const stillExists = booksRef.current.some((item) => item.id === book.id && item.hasCover);
          if (!stillExists) {
            attemptedRef.current.delete(book.id);
            continue;
          }
          const url = URL.createObjectURL(blob);
          urlsRef.current[book.id] = url;
          setUrls({ ...urlsRef.current });
        } catch {
          attemptedRef.current.delete(book.id);
        }
      }
    })();
  }, [books, revision]);

  useEffect(() => {
    return () => {
      generationRef.current += 1;
      for (const url of Object.values(urlsRef.current)) URL.revokeObjectURL(url);
      urlsRef.current = {};
    };
  }, []);

  // Enquanto a nova revisão não foi processada, não reutiliza URLs antigas (por exemplo,
  // após restaurar um backup que preserva o id do livro e sua capa).
  if (revisionRef.current !== revision) return {};
  return urls;
}
