import { AlertCircle, CheckCircle2, Clock3, LoaderCircle, X } from 'lucide-react';
import { Sheet } from '../../components/Sheet';
import { formatBytes } from '../../lib/utils';
import type { ImportQueueItem } from '../../types';

interface ImportSheetProps {
  items: ImportQueueItem[];
  onClose: () => void;
}

export function ImportSheet({ items, onClose }: ImportSheetProps) {
  if (items.length === 0) return null;
  const active = items.some((item) => item.status === 'pending' || item.status === 'processing');
  const done = items.filter((item) => item.status === 'done').length;
  const failed = items.filter((item) => item.status === 'error').length;
  const currentIndex = items.findIndex((item) => item.status === 'processing');
  const current = currentIndex >= 0 ? items[currentIndex] : null;
  const total = items.length;

  const title = active
    ? total === 1
      ? 'Importando livro'
      : `Importando ${Math.min((currentIndex >= 0 ? currentIndex : done) + 1, total)} de ${total}`
    : failed > 0
      ? 'Importação concluída com avisos'
      : total === 1
        ? 'Livro adicionado à estante'
        : 'Livros adicionados à estante';

  return (
    <Sheet open onClose={() => (active ? undefined : onClose())} labelledBy="import-title" className="import-sheet" closeOnBackdrop={!active}>
      <div className="sheet-header">
        <div>
          <span className="eyebrow">Adicionar à biblioteca</span>
          <h2 id="import-title">{title}</h2>
        </div>
        {!active ? (
          <button type="button" className="icon-btn subtle" onClick={onClose} aria-label="Fechar importação">
            <X size={20} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {active && current ? (
        <div className="import-current" aria-live="polite">
          <div className="import-current-head">
            <span className="import-current-name">{current.fileName}</span>
            <span className="import-current-percent">{Math.round(current.progress * 100)}%</span>
          </div>
          <div className="progress-track progress-track-lg">
            <span style={{ width: `${Math.round(current.progress * 100)}%` }} />
          </div>
          <p className="import-current-stage">{current.stage || 'Processando…'}</p>
        </div>
      ) : null}

      <ul className="import-list" aria-label="Arquivos selecionados">
        {items.map((item) => (
          <li key={item.id} className={`import-item is-${item.status}`}>
            <span className="import-item-icon" aria-hidden="true">
              {item.status === 'done' ? (
                <CheckCircle2 size={20} />
              ) : item.status === 'error' ? (
                <AlertCircle size={20} />
              ) : item.status === 'processing' ? (
                <LoaderCircle size={20} className="spin" />
              ) : (
                <Clock3 size={20} />
              )}
            </span>
            <div className="import-item-body">
              <div className="import-item-head">
                <span className="import-item-name">{item.fileName}</span>
                <span className="import-item-size">{formatBytes(item.size)}</span>
              </div>
              {item.status === 'error' ? (
                <p className="import-item-error">{item.error ?? 'Não foi possível importar este arquivo.'}</p>
              ) : item.status === 'done' ? (
                <p className="import-item-ok">Adicionado à biblioteca</p>
              ) : item.status === 'processing' ? (
                <div className="progress-track progress-track-sm">
                  <span style={{ width: `${Math.round(item.progress * 100)}%` }} />
                </div>
              ) : (
                <p className="import-item-wait">Aguardando…</p>
              )}
            </div>
          </li>
        ))}
      </ul>

      <div className="import-footer">
        {active ? (
          <p className="import-note">
            Mantenha o aplicativo aberto até terminar. Os arquivos são processados apenas neste dispositivo.
          </p>
        ) : (
          <>
            <p className="import-summary">
              {done > 0 ? `${done} ${done === 1 ? 'livro importado' : 'livros importados'}` : 'Nenhum livro importado'}
              {failed > 0 ? ` · ${failed} ${failed === 1 ? 'falha' : 'falhas'}` : ''}
            </p>
            <button type="button" className="btn btn-primary btn-large btn-block" onClick={onClose} autoFocus>
              Concluir
            </button>
          </>
        )}
      </div>
    </Sheet>
  );
}
