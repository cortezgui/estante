import type { BookFormat, BookMetadata } from '../../types';

export interface PreparedBook {
  format: BookFormat;
  title: string;
  author?: string;
  metadata: BookMetadata;
  /** Miniatura JPEG; null quando não foi possível extrair uma capa. */
  cover: Blob | null;
  /** Conteúdo que será persistido no IndexedDB (EPUB já higienizado). */
  storedData: ArrayBuffer;
  mimeType: string;
  fileName: string;
  size: number;
}

/** Informa progresso de 0 a 1 e uma descrição curta da etapa atual. */
export type ProgressReporter = (fraction: number, stage: string) => void;
