import { normalizeSearch } from '../../lib/utils';
import type { BookFormat, BookRecord } from '../../types';

export type SortOption = 'recent' | 'title' | 'author' | 'lastOpened';
export type FormatFilter = 'all' | BookFormat;
export type StatusFilter = 'all' | 'favorites' | 'inProgress' | 'finished';

export function isFinished(book: BookRecord): boolean {
  return book.progress.percentage >= 0.999;
}

export function hasStarted(book: BookRecord): boolean {
  const progress = book.progress;
  return (
    progress.percentage > 0 ||
    Boolean(progress.cfi) ||
    (progress.currentPage !== undefined && progress.currentPage > 1) ||
    Boolean(progress.updatedAt)
  );
}

export function isInProgress(book: BookRecord): boolean {
  return hasStarted(book) && !isFinished(book);
}

export function progressFraction(book: BookRecord): number {
  if (!Number.isFinite(book.progress.percentage)) return 0;
  return Math.min(1, Math.max(0, book.progress.percentage));
}

const titleCollator = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });

export function sortBooks(books: BookRecord[], sort: SortOption): BookRecord[] {
  const copy = [...books];
  switch (sort) {
    case 'title':
      return copy.sort((a, b) => titleCollator.compare(a.title, b.title));
    case 'author':
      return copy.sort((a, b) => {
        const authorA = a.author ?? '';
        const authorB = b.author ?? '';
        if (!authorA && authorB) return 1;
        if (authorA && !authorB) return -1;
        return titleCollator.compare(authorA, authorB) || titleCollator.compare(a.title, b.title);
      });
    case 'lastOpened':
      return copy.sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0) || b.addedAt - a.addedAt);
    case 'recent':
    default:
      return copy.sort((a, b) => b.addedAt - a.addedAt);
  }
}

export function filterBooks(
  books: BookRecord[],
  search: string,
  format: FormatFilter,
  sort: SortOption,
  status: StatusFilter = 'all',
  collectionBookIds?: Set<string> | null,
): BookRecord[] {
  const query = normalizeSearch(search);
  const filtered = books.filter((book) => {
    if (format !== 'all' && book.format !== format) return false;
    if (status === 'favorites' && !book.favorite) return false;
    if (status === 'inProgress' && !isInProgress(book)) return false;
    if (status === 'finished' && !isFinished(book)) return false;
    if (collectionBookIds && !collectionBookIds.has(book.id)) return false;
    if (!query) return true;
    const haystack = normalizeSearch(`${book.title} ${book.author ?? ''} ${book.fileName}`);
    return haystack.includes(query);
  });
  return sortBooks(filtered, sort);
}

export function formatFilterLabel(filter: FormatFilter): string {
  return filter === 'all' ? 'Todos' : filter.toUpperCase();
}
