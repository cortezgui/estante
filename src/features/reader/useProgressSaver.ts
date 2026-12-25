import { useCallback, useEffect, useRef } from 'react';
import { updateBook } from '../../db/database';
import type { BookPreferences, BookProgress } from '../../types';
import { registerReaderFlush } from './readerFlush';

export interface ProgressPatch {
  progress?: BookProgress;
  preferences?: BookPreferences;
}

export interface ProgressSaver {
  schedule: (patch: ProgressPatch, delayMs?: number) => void;
  flush: () => Promise<void>;
}

/**
 * Agrupa gravações de progresso/preferências e garante o salvamento ao sair,
 * ao esconder a aba e ao fechar o aplicativo (pagehide/beforeunload).
 */
export function useProgressSaver(bookId: string): ProgressSaver {
  const pendingRef = useRef<ProgressPatch>({});
  const timerRef = useRef<number | null>(null);
  const chainRef = useRef<Promise<void>>(Promise.resolve());

  const flush = useCallback((): Promise<void> => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const pending = pendingRef.current;
    pendingRef.current = {};
    if (!pending.progress && !pending.preferences) return chainRef.current;

    const run = async () => {
      try {
        await updateBook(bookId, {
          ...(pending.progress ? { progress: pending.progress } : {}),
          ...(pending.preferences ? { preferences: pending.preferences } : {}),
        });
      } catch {
        // Sem espaço ou banco indisponível: não interrompe a leitura em andamento.
      }
    };
    chainRef.current = chainRef.current.then(run, run);
    return chainRef.current;
  }, [bookId]);

  const schedule = useCallback(
    (patch: ProgressPatch, delayMs = 450) => {
      if (patch.progress) pendingRef.current.progress = patch.progress;
      if (patch.preferences) pendingRef.current.preferences = patch.preferences;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        void flush();
      }, delayMs);
    },
    [flush],
  );

  useEffect(() => registerReaderFlush(flush), [flush]);

  useEffect(() => {
    const onPageHide = () => {
      void flush();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') void flush();
    };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
      void flush();
    };
  }, [flush]);

  return { schedule, flush };
}
