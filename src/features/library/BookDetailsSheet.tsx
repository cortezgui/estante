import { useEffect, useMemo, useState } from 'react';
import { Check, Clock, Download, FolderPlus, RefreshCw, Star, Trash2, X } from 'lucide-react';
import { Sheet } from '../../components/Sheet';
import { listReadingSessions } from '../../db/database';
import { formatBytes, formatDate, formatDateTime, formatDuration, formatPercent } from '../../lib/utils';
import type { BookRecord, CollectionRecord, ReadingSessionRecord } from '../../types';
import { FORMAT_LABELS } from '../../types';
import { computeReadingStats } from '../reader/readingStats';
import { BookCover } from './BookCover';
import { hasStarted, isFinished, progressFraction } from './libraryUtils';

interface BookDetailsSheetProps {
  book: BookRecord | null;
  coverUrl?: string;
  busyAction?: 'download' | null;
  onClose: () => void;
  onRead: (book: BookRecord) => void;
  onRestart: (book: BookRecord) => void;
  onDownload: (book: BookRecord) => void;
  onDelete: (book: BookRecord) => void;
  collections: CollectionRecord[];
  onToggleFavorite: (book: BookRecord) => void;
  onCreateCollection: (name: string, bookId: string) => void;
  onToggleBookInCollection: (collectionId: string, bookId: string) => void;
}

interface DetailsContentProps extends Omit<BookDetailsSheetProps, 'book'> {
  book: BookRecord;
}

function DetailsContent({
  book,
  coverUrl,
  busyAction,
  onClose,
  onRead,
  onRestart,
  onDownload,
  onDelete,
  collections,
  onToggleFavorite,
  onCreateCollection,
  onToggleBookInCollection,
}: DetailsContentProps) {
  const [sessions, setSessions] = useState<ReadingSessionRecord[]>([]);
  const [newCollection, setNewCollection] = useState('');

  useEffect(() => {
    let cancelled = false;
    void listReadingSessions(book.id)
      .then((list) => {
        if (!cancelled) setSessions(list);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [book.id]);

  const stats = useMemo(() => computeReadingStats(sessions), [sessions]);

  const fraction = progressFraction(book);
  const finished = isFinished(book);
  const started = hasStarted(book);

  const primaryLabel = finished ? 'Abrir livro' : started ? 'Continuar leitura' : 'Começar a ler';
  const pagesLabel =
    book.format === 'epub'
      ? book.metadata.chapterCount
        ? `${book.metadata.chapterCount} ${book.metadata.chapterCount === 1 ? 'seção' : 'seções'}`
        : '—'
      : book.metadata.pageCount
        ? `${book.metadata.pageCount} ${book.metadata.pageCount === 1 ? 'página' : 'páginas'}`
        : '—';

  const submitCollection = () => {
    const name = newCollection.trim();
    if (!name) return;
    onCreateCollection(name, book.id);
    setNewCollection('');
  };

  return (
    <Sheet open onClose={onClose} labelledBy="details-title" className="details-sheet">
      <div className="sheet-header">
        <div>
          <span className="eyebrow">Detalhes do livro</span>
          <h2 id="details-title" className="sr-only">
            Detalhes de {book.title}
          </h2>
        </div>
        <button type="button" className="icon-btn subtle" onClick={onClose} aria-label="Fechar detalhes">
          <X size={20} aria-hidden="true" />
        </button>
      </div>

      <div className="details-layout">
        <div className="details-cover-wrap">
          <BookCover book={book} coverUrl={coverUrl} className="details-cover" />
          <span className="format-chip details-format">{FORMAT_LABELS[book.format]}</span>
        </div>

        <div className="details-info">
          <div className="details-title-row">
            <div>
              <h2 className="details-title">{book.title}</h2>
              <p className="details-author">{book.author || 'Autor não informado'}</p>
            </div>
            <button
              type="button"
              className={`details-favorite-btn ${book.favorite ? 'is-active' : ''}`}
              onClick={() => onToggleFavorite(book)}
              aria-pressed={Boolean(book.favorite)}
              aria-label={book.favorite ? `Remover ${book.title} dos favoritos` : `Favoritar ${book.title}`}
              data-testid="details-favorite-toggle"
            >
              <Star size={19} aria-hidden="true" fill={book.favorite ? 'currentColor' : 'none'} />
            </button>
          </div>
          {book.metadata.description ? (
            <p className="details-description">{book.metadata.description}</p>
          ) : null}

          <div className="details-progress-card">
            <div className="details-progress-head">
              <span>
                {finished ? 'Leitura concluída' : started ? 'Seu progresso' : 'Ainda não iniciado'}
              </span>
              <strong>{formatPercent(fraction)}</strong>
            </div>
            <div
              className={`progress-track ${finished ? 'is-complete' : ''}`}
              role="progressbar"
              aria-label="Progresso de leitura"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(fraction * 100)}
            >
              <span style={{ width: `${Math.round(fraction * 100)}%` }} />
            </div>
            {book.progress.updatedAt ? (
              <p className="details-progress-date">Último registro em {formatDateTime(book.progress.updatedAt)}</p>
            ) : null}
          </div>

          <dl className="details-meta">
            <div>
              <dt>Formato</dt>
              <dd>{FORMAT_LABELS[book.format]}</dd>
            </div>
            <div>
              <dt>{book.format === 'epub' ? 'Seções' : 'Páginas'}</dt>
              <dd>{pagesLabel}</dd>
            </div>
            <div>
              <dt>Tamanho</dt>
              <dd>{formatBytes(book.size)}</dd>
            </div>
            <div>
              <dt>Adicionado em</dt>
              <dd>{formatDate(book.addedAt)}</dd>
            </div>
            <div>
              <dt>Último acesso</dt>
              <dd>{book.lastOpenedAt ? formatDate(book.lastOpenedAt) : 'Ainda não aberto'}</dd>
            </div>
            <div>
              <dt>Arquivo</dt>
              <dd className="details-filename">{book.fileName}</dd>
            </div>
          </dl>

          <section className="details-stats" aria-label="Estatísticas de leitura">
            <h3 className="details-section-title">
              <Clock size={16} aria-hidden="true" />
              Tempo de leitura
            </h3>
            <div className="stats-grid details-stats-grid">
              <div className="stat-card">
                <span>Tempo total</span>
                <strong data-testid="details-total-time">{formatDuration(stats.totalMs)}</strong>
              </div>
              <div className="stat-card">
                <span>Sessões</span>
                <strong data-testid="details-session-count">{stats.sessionCount}</strong>
              </div>
              <div className="stat-card">
                <span>Última leitura</span>
                <strong>{stats.lastSessionAt ? formatDateTime(stats.lastSessionAt) : '—'}</strong>
              </div>
            </div>
          </section>

          <section className="details-collections" aria-label="Coleções">
            <h3 className="details-section-title">
              <FolderPlus size={16} aria-hidden="true" />
              Coleções
            </h3>
            {collections.length === 0 ? (
              <p className="details-collections-empty">
                Crie uma coleção para organizar este livro com outros títulos.
              </p>
            ) : (
              <div className="details-collection-list">
                {collections.map((collection) => {
                  const checked = collection.bookIds.includes(book.id);
                  return (
                    <label key={collection.id} className={`details-collection-item ${checked ? 'is-checked' : ''}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => onToggleBookInCollection(collection.id, book.id)}
                      />
                      <span className="details-collection-check" aria-hidden="true">
                        {checked ? <Check size={13} /> : null}
                      </span>
                      <span>{collection.name}</span>
                    </label>
                  );
                })}
              </div>
            )}
            <form
              className="collection-form details-collection-form"
              onSubmit={(event) => {
                event.preventDefault();
                submitCollection();
              }}
            >
              <input
                type="text"
                value={newCollection}
                onChange={(event) => setNewCollection(event.target.value)}
                placeholder="Nova coleção com este livro"
                aria-label="Nome da nova coleção com este livro"
                maxLength={80}
                autoComplete="off"
              />
              <button type="submit" className="btn btn-secondary btn-small" disabled={!newCollection.trim()}>
                Adicionar
              </button>
            </form>
          </section>

          <div className="details-actions">
            <button type="button" className="btn btn-primary btn-large btn-block" onClick={() => onRead(book)}>
              {primaryLabel}
            </button>
            <div className="details-action-grid">
              {started ? (
                <button type="button" className="btn btn-secondary" onClick={() => onRestart(book)}>
                  <RefreshCw size={17} aria-hidden="true" />
                  Recomeçar leitura
                </button>
              ) : null}
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onDownload(book)}
                disabled={busyAction === 'download'}
              >
                <Download size={17} aria-hidden="true" />
                {busyAction === 'download' ? 'Preparando…' : 'Baixar arquivo'}
              </button>
            </div>
            <button type="button" className="btn btn-danger-ghost btn-block" onClick={() => onDelete(book)}>
              <Trash2 size={17} aria-hidden="true" />
              Excluir livro
            </button>
          </div>
        </div>
      </div>
    </Sheet>
  );
}

export function BookDetailsSheet({ book, ...rest }: BookDetailsSheetProps) {
  if (!book) return null;
  return <DetailsContent key={book.id} book={book} {...rest} />;
}
