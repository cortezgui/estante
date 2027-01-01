import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addReadingSession, listReadingSessions } from '../../db/database';
import { createId } from '../../lib/utils';
import type { ReadingSessionRecord } from '../../types';
import { computeReadingStats, type ReadingStatsSummary } from './readingStats';

export interface ReadingSessionState {
  /** Tempo ativo desde que o leitor foi aberto (segmentos já encerrados + segmento atual). */
  elapsedMs: number;
  /** Estatísticas das sessões persistidas anteriormente. */
  stats: ReadingStatsSummary;
  /** Sessões anteriores já persistidas, da mais recente para a mais antiga. */
  sessions: ReadingSessionRecord[];
  /** Tempo total incluindo a sessão atual. */
  totalWithCurrentMs: number;
}

const MIN_SEGMENT_MS = 1000;

/**
 * Mede o tempo efetivamente ativo de leitura. Segmentos só são gravados quando
 * têm pelo menos um segundo e a aba está visível; ao ocultar a aba, o tempo é
 * pausado e consolidado.
 */
export function useReadingSession(bookId: string): ReadingSessionState {
  const [baseSessions, setBaseSessions] = useState<ReadingSessionRecord[]>([]);
  const [elapsedMs, setElapsedMs] = useState(0);
  const accumulatedRef = useRef(0);
  const segmentStartRef = useRef<number | null>(null);
  const bookIdRef = useRef(bookId);
  bookIdRef.current = bookId;

  useEffect(() => {
    let cancelled = false;
    void listReadingSessions(bookId)
      .then((sessions) => {
        if (!cancelled) setBaseSessions(sessions);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [bookId]);

  const commitSegment = useCallback(() => {
    const startedAt = segmentStartRef.current;
    if (startedAt === null) return;
    const endedAt = Date.now();
    const durationMs = endedAt - startedAt;
    segmentStartRef.current = null;
    if (durationMs < MIN_SEGMENT_MS) return;
    accumulatedRef.current += durationMs;
    const record: ReadingSessionRecord = {
      id: createId(),
      bookId: bookIdRef.current,
      startedAt,
      endedAt,
      durationMs,
    };
    void addReadingSession(record).catch(() => undefined);
  }, []);

  useEffect(() => {
    accumulatedRef.current = 0;
    setElapsedMs(0);
    segmentStartRef.current = Date.now();

    const tick = () => {
      const startedAt = segmentStartRef.current;
      const running = startedAt === null ? 0 : Date.now() - startedAt;
      setElapsedMs(accumulatedRef.current + running);
    };
    const timer = window.setInterval(tick, 1000);

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        commitSegment();
        tick();
      } else if (segmentStartRef.current === null) {
        segmentStartRef.current = Date.now();
      }
    };
    const onPageHide = () => {
      commitSegment();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      commitSegment();
    };
  }, [bookId, commitSegment]);

  const stats = useMemo(() => computeReadingStats(baseSessions), [baseSessions]);
  const sessions = useMemo(
    () => [...baseSessions].sort((a, b) => b.endedAt - a.endedAt).slice(0, 12),
    [baseSessions],
  );

  return {
    elapsedMs,
    stats,
    sessions,
    totalWithCurrentMs: stats.totalMs + elapsedMs,
  };
}
