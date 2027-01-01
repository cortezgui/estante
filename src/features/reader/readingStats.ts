import type { ReadingSessionRecord } from '../../types';

export interface ReadingStatsSummary {
  totalMs: number;
  sessionCount: number;
  lastSessionAt: number | null;
  /** Média de tempo por sessão, em ms. */
  averageSessionMs: number;
  sessions: ReadingSessionRecord[];
}

export function computeReadingStats(sessions: ReadingSessionRecord[]): ReadingStatsSummary {
  const ordered = [...sessions].sort((a, b) => b.startedAt - a.startedAt);
  let totalMs = 0;
  let lastSessionAt: number | null = null;
  for (const session of ordered) {
    if (Number.isFinite(session.durationMs) && session.durationMs > 0) totalMs += session.durationMs;
    if (lastSessionAt === null || session.endedAt > lastSessionAt) lastSessionAt = session.endedAt;
  }
  return {
    totalMs,
    sessionCount: ordered.length,
    lastSessionAt,
    averageSessionMs: ordered.length > 0 ? totalMs / ordered.length : 0,
    sessions: ordered,
  };
}

/**
 * Estima o tempo restante com base na velocidade real de leitura: usa o tempo
 * já registrado e o progresso efetivamente alcançado. Sem dados suficientes
 * (progresso muito baixo ou pouco tempo medido), retorna null em vez de inventar
 * uma estimativa.
 */
export function estimateRemainingMs(
  progress: number,
  totalReadingMs: number,
  minimumReadingMs = 15_000,
): number | null {
  if (!Number.isFinite(progress) || !Number.isFinite(totalReadingMs)) return null;
  if (progress >= 0.999) return 0;
  if (progress <= 0.02 || totalReadingMs < minimumReadingMs) return null;
  const remaining = totalReadingMs * ((1 - clampFraction(progress)) / clampFraction(progress));
  if (!Number.isFinite(remaining) || remaining <= 0) return null;
  // Arredonda para o minuto mais próximo em leituras longas para não sugerir precisão falsa.
  if (remaining >= 10 * 60_000) return Math.round(remaining / 60_000) * 60_000;
  return Math.round(remaining / 1000) * 1000;
}

function clampFraction(value: number): number {
  return Math.min(0.999, Math.max(0.001, value));
}
