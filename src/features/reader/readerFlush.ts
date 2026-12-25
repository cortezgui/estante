type FlushFn = () => Promise<void>;

let activeFlush: FlushFn | null = null;

export function registerReaderFlush(flush: FlushFn): () => void {
  activeFlush = flush;
  return () => {
    if (activeFlush === flush) activeFlush = null;
  };
}

/** Garante que o progresso pendente seja gravado antes de atualizar a biblioteca. */
export async function flushActiveReader(): Promise<void> {
  if (!activeFlush) return;
  try {
    await activeFlush();
  } catch {
    // A gravação é best-effort; o fechamento do leitor não pode ser bloqueado.
  }
}
