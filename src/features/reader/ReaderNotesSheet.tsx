import { useMemo, useState } from 'react';
import { BarChart3, Bookmark, Clock, Highlighter, MessageSquareText, Trash2, X } from 'lucide-react';
import { Sheet } from '../../components/Sheet';
import { formatDateTime, formatDuration, formatPercent } from '../../lib/utils';
import {
  HIGHLIGHT_COLORS,
  type AnnotationRecord,
  type BookFormat,
  type BookmarkRecord,
  type HighlightRecord,
} from '../../types';
import type { ReadingSessionState } from './useReadingSession';

type NotesTab = 'bookmarks' | 'highlights' | 'notes' | 'history' | 'stats';

export interface ReaderHistoryEntry {
  id: string;
  label: string;
  detail: string;
}

interface ReaderNotesSheetProps {
  open: boolean;
  initialTab?: NotesTab;
  onClose: () => void;
  format: BookFormat;
  currentLabel: string;
  currentPercent: number;
  canHighlight: boolean;
  bookmarks: BookmarkRecord[];
  highlights: HighlightRecord[];
  annotations: AnnotationRecord[];
  session: ReadingSessionState;
  remainingMs: number | null;
  history?: ReaderHistoryEntry[];
  onGoToHistory?: (id: string) => void;
  onAddBookmark: (input: { label: string; note?: string }) => void;
  onDeleteBookmark: (id: string) => void;
  onGoToBookmark: (bookmark: BookmarkRecord) => void;
  onGoToHighlight: (highlight: HighlightRecord) => void;
  onDeleteHighlight: (id: string) => void;
  onAddAnnotation: (highlightId: string, text: string) => void;
  onUpdateAnnotation: (id: string, text: string) => void;
  onDeleteAnnotation: (id: string) => void;
}

export function ReaderNotesSheet({
  open,
  initialTab = 'bookmarks',
  onClose,
  format,
  currentLabel,
  currentPercent,
  canHighlight,
  bookmarks,
  highlights,
  annotations,
  session,
  remainingMs,
  history = [],
  onGoToHistory,
  onAddBookmark,
  onDeleteBookmark,
  onGoToBookmark,
  onGoToHighlight,
  onDeleteHighlight,
  onAddAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
}: ReaderNotesSheetProps) {
  const tabs = useMemo<Array<{ id: NotesTab; label: string; icon: React.ReactNode }>>(() => {
    const list: Array<{ id: NotesTab; label: string; icon: React.ReactNode }> = [
      { id: 'bookmarks', label: 'Marcadores', icon: <Bookmark size={15} aria-hidden="true" /> },
    ];
    if (canHighlight) {
      list.push(
        { id: 'highlights', label: 'Destaques', icon: <Highlighter size={15} aria-hidden="true" /> },
        { id: 'notes', label: 'Notas', icon: <MessageSquareText size={15} aria-hidden="true" /> },
      );
    }
    list.push({ id: 'history', label: 'Histórico', icon: <Clock size={15} aria-hidden="true" /> });
    list.push({ id: 'stats', label: 'Estatísticas', icon: <BarChart3 size={15} aria-hidden="true" /> });
    return list;
  }, [canHighlight]);

  const safeInitialTab: NotesTab =
    !canHighlight && (initialTab === 'highlights' || initialTab === 'notes') ? 'bookmarks' : initialTab;
  const [tab, setTab] = useState<NotesTab>(safeInitialTab);
  const [label, setLabel] = useState(currentLabel);
  const [bookmarkNote, setBookmarkNote] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [wasOpen, setWasOpen] = useState(open);
  const [panelContext, setPanelContext] = useState(`${initialTab}|${canHighlight}`);

  // Inicializa o formulário de marcador no instante em que o painel abre (antes
  // da primeira pintura), sem sobrescrever o que o usuário digita se a posição
  // do livro mudar com o painel aberto.
  const contextKey = `${initialTab}|${canHighlight}`;
  if (open !== wasOpen || contextKey !== panelContext) {
    const opening = open && !wasOpen;
    setWasOpen(open);
    if (contextKey !== panelContext) setPanelContext(contextKey);
    if (open) {
      setTab(safeInitialTab);
      if (opening) {
        setLabel(currentLabel);
        setBookmarkNote('');
      }
      setConfirming(null);
    }
  }

  const annotationsByHighlight = useMemo(() => {
    const map = new Map<string, AnnotationRecord[]>();
    for (const note of annotations) {
      const list = map.get(note.highlightId) ?? [];
      list.push(note);
      map.set(note.highlightId, list);
    }
    return map;
  }, [annotations]);

  const defaultLabel = currentLabel || 'Posição atual';
  const submitBookmark = () => {
    onAddBookmark({ label: label.trim() || defaultLabel, note: bookmarkNote.trim() || undefined });
    setBookmarkNote('');
  };

  return (
    <Sheet open={open} onClose={onClose} labelledBy="notes-title" className="notes-sheet">
      <div className="sheet-header">
        <div>
          <span className="eyebrow">Leitura</span>
          <h2 id="notes-title">Marcadores e notas</h2>
        </div>
        <button type="button" className="icon-btn subtle" onClick={onClose} aria-label="Fechar marcadores e notas">
          <X size={20} aria-hidden="true" />
        </button>
      </div>

      <div className="settings-tabs" role="tablist" aria-label="Marcadores, destaques, notas e estatísticas">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={`settings-tab ${tab === item.id ? 'is-active' : ''}`}
            onClick={() => {
              setTab(item.id);
              setConfirming(null);
            }}
            data-testid={`notes-tab-${item.id}`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="notes-body">
        {tab === 'bookmarks' ? (
          <>
            <div className="notes-form-card">
              <strong>Marcar esta posição</strong>
              <p>
                {format === 'epub'
                  ? 'O marcador guarda a posição exata no texto.'
                  : 'O marcador guarda a página atual.'}{' '}
                Posição: {currentLabel} · {formatPercent(currentPercent)}
              </p>
              <label className="field-label" htmlFor="bookmark-label">
                Nome do marcador
              </label>
              <input
                id="bookmark-label"
                type="text"
                className="text-input"
                value={label}
                maxLength={120}
                onChange={(event) => setLabel(event.target.value)}
                placeholder={defaultLabel}
                data-testid="bookmark-label-input"
              />
              <label className="field-label" htmlFor="bookmark-note">
                Descrição (opcional)
              </label>
              <textarea
                id="bookmark-note"
                className="text-input text-area"
                rows={2}
                value={bookmarkNote}
                maxLength={500}
                onChange={(event) => setBookmarkNote(event.target.value)}
                placeholder="Ex.: trecho importante para revisar"
              />
              <button type="button" className="btn btn-primary btn-small" onClick={submitBookmark} data-testid="add-bookmark">
                <Bookmark size={16} aria-hidden="true" />
                Salvar marcador
              </button>
            </div>

            {bookmarks.length === 0 ? (
              <p className="notes-empty">Nenhum marcador salvo neste livro ainda.</p>
            ) : (
              <ul className="notes-list">
                {bookmarks.map((bookmark) => {
                  const confirmKey = `bookmark-${bookmark.id}`;
                  return (
                    <li key={bookmark.id} className="notes-item">
                      <div className="notes-item-head">
                        <strong>{bookmark.label}</strong>
                        <span>{formatPercent(bookmark.percentage)}</span>
                      </div>
                      {bookmark.note ? <p className="notes-item-note">{bookmark.note}</p> : null}
                      <div className="notes-item-meta">
                        {bookmark.chapter ? <span>{bookmark.chapter}</span> : null}
                        {bookmark.page ? <span>Página {bookmark.page}</span> : null}
                        <span>{formatDateTime(bookmark.createdAt)}</span>
                      </div>
                      <div className="notes-item-actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-small"
                          onClick={() => {
                            onGoToBookmark(bookmark);
                            onClose();
                          }}
                        >
                          Ir para o marcador
                        </button>
                        {confirming === confirmKey ? (
                          <>
                            <button
                              type="button"
                              className="btn btn-danger btn-small"
                              onClick={() => {
                                onDeleteBookmark(bookmark.id);
                                setConfirming(null);
                              }}
                            >
                              Confirmar exclusão
                            </button>
                            <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirming(null)}>
                              Cancelar
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="icon-btn subtle"
                            onClick={() => setConfirming(confirmKey)}
                            aria-label={`Excluir marcador ${bookmark.label}`}
                          >
                            <Trash2 size={16} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        ) : null}

        {tab === 'highlights' ? (
          <>
            {!canHighlight ? (
              <div className="inline-note">
                <Highlighter size={17} aria-hidden="true" />
                <span>
                  Quadrinhos são imagens: não há seleção de texto. Use os marcadores de página acima para guardar
                  posições.
                </span>
              </div>
            ) : highlights.length === 0 ? (
              <p className="notes-empty">
                Nenhum destaque ainda. Selecione um trecho durante a leitura para destacar e anotar.
              </p>
            ) : (
              <ul className="notes-list">
                {highlights.map((highlight) => {
                  const confirmKey = `highlight-${highlight.id}`;
                  const color = HIGHLIGHT_COLORS[highlight.color] ?? HIGHLIGHT_COLORS.amarelo;
                  return (
                    <li key={highlight.id} className="notes-item highlight-item">
                      <span className="highlight-color-bar" style={{ background: color.hex }} aria-hidden="true" />
                      <blockquote className="highlight-quote">{highlight.text}</blockquote>
                      <div className="notes-item-meta">
                        {highlight.chapter ? <span>{highlight.chapter}</span> : null}
                        {highlight.page ? <span>Página {highlight.page}</span> : null}
                        <span>{formatDateTime(highlight.createdAt)}</span>
                      </div>
                      <div className="notes-item-actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-small"
                          onClick={() => {
                            onGoToHighlight(highlight);
                            onClose();
                          }}
                        >
                          Ir para o trecho
                        </button>
                        {confirming === confirmKey ? (
                          <>
                            <button
                              type="button"
                              className="btn btn-danger btn-small"
                              onClick={() => {
                                onDeleteHighlight(highlight.id);
                                setConfirming(null);
                              }}
                            >
                              Confirmar exclusão
                            </button>
                            <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirming(null)}>
                              Cancelar
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="icon-btn subtle"
                            onClick={() => setConfirming(confirmKey)}
                            aria-label="Excluir destaque"
                          >
                            <Trash2 size={16} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        ) : null}

        {tab === 'notes' ? (
          <>
            {!canHighlight ? (
              <div className="inline-note">
                <MessageSquareText size={17} aria-hidden="true" />
                <span>As anotações ficam vinculadas a um destaque de texto. Este formato não tem texto selecionável.</span>
              </div>
            ) : highlights.length === 0 ? (
              <p className="notes-empty">Destaque um trecho primeiro para poder adicionar anotações a ele.</p>
            ) : (
              <ul className="notes-list">
                {highlights.map((highlight) => {
                  const linked = annotationsByHighlight.get(highlight.id) ?? [];
                  const color = HIGHLIGHT_COLORS[highlight.color] ?? HIGHLIGHT_COLORS.amarelo;
                  return (
                    <li key={highlight.id} className="notes-item">
                      <blockquote className="highlight-quote" style={{ borderColor: color.hex }}>
                        “{highlight.text}”
                      </blockquote>
                      {linked.length > 0 ? (
                        <ul className="annotation-list">
                          {linked.map((annotation) => {
                            const confirmKey = `note-${annotation.id}`;
                            const editing = editingNoteId === annotation.id;
                            return (
                              <li key={annotation.id} className="annotation-item">
                                {editing ? (
                                  <>
                                    <textarea
                                      className="text-input text-area"
                                      rows={3}
                                      value={editingText}
                                      onChange={(event) => setEditingText(event.target.value)}
                                      aria-label="Editar anotação"
                                    />
                                    <div className="notes-item-actions">
                                      <button
                                        type="button"
                                        className="btn btn-primary btn-small"
                                        onClick={() => {
                                          const text = editingText.trim();
                                          if (text) onUpdateAnnotation(annotation.id, text);
                                          setEditingNoteId(null);
                                        }}
                                      >
                                        Salvar
                                      </button>
                                      <button
                                        type="button"
                                        className="btn btn-ghost btn-small"
                                        onClick={() => setEditingNoteId(null)}
                                      >
                                        Cancelar
                                      </button>
                                    </div>
                                  </>
                                ) : (
                                  <>
                                    <p>{annotation.text}</p>
                                    <div className="notes-item-meta">
                                      <span>{formatDateTime(annotation.updatedAt)}</span>
                                    </div>
                                    <div className="notes-item-actions">
                                      <button
                                        type="button"
                                        className="btn btn-secondary btn-small"
                                        onClick={() => {
                                          setEditingNoteId(annotation.id);
                                          setEditingText(annotation.text);
                                        }}
                                      >
                                        Editar
                                      </button>
                                      {confirming === confirmKey ? (
                                        <>
                                          <button
                                            type="button"
                                            className="btn btn-danger btn-small"
                                            onClick={() => {
                                              onDeleteAnnotation(annotation.id);
                                              setConfirming(null);
                                            }}
                                          >
                                            Confirmar exclusão
                                          </button>
                                          <button
                                            type="button"
                                            className="btn btn-ghost btn-small"
                                            onClick={() => setConfirming(null)}
                                          >
                                            Cancelar
                                          </button>
                                        </>
                                      ) : (
                                        <button
                                          type="button"
                                          className="icon-btn subtle"
                                          onClick={() => setConfirming(confirmKey)}
                                          aria-label="Excluir anotação"
                                        >
                                          <Trash2 size={16} aria-hidden="true" />
                                        </button>
                                      )}
                                    </div>
                                  </>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      ) : null}
                      <div className="note-add-row">
                        <textarea
                          className="text-input text-area"
                          rows={2}
                          value={noteDrafts[highlight.id] ?? ''}
                          onChange={(event) =>
                            setNoteDrafts((current) => ({ ...current, [highlight.id]: event.target.value }))
                          }
                          placeholder="Escreva uma anotação para este trecho…"
                          aria-label="Nova anotação"
                        />
                        <button
                          type="button"
                          className="btn btn-secondary btn-small"
                          onClick={() => {
                            const text = (noteDrafts[highlight.id] ?? '').trim();
                            if (!text) return;
                            onAddAnnotation(highlight.id, text);
                            setNoteDrafts((current) => ({ ...current, [highlight.id]: '' }));
                          }}
                        >
                          Adicionar nota
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {!canHighlight ? (
              <div className="inline-note">
                <Highlighter size={17} aria-hidden="true" />
                <span>Em quadrinhos, use os marcadores de página.</span>
              </div>
            ) : null}
          </>
        ) : null}

        {tab === 'history' ? (
          history.length === 0 ? (
            <p className="notes-empty">As posições visitadas durante esta leitura aparecerão aqui.</p>
          ) : (
            <ul className="notes-list">
              {history.map((entry) => (
                <li key={entry.id} className="notes-item history-item">
                  <div className="notes-item-head">
                    <strong>{entry.label}</strong>
                    <span>{entry.detail}</span>
                  </div>
                  <div className="notes-item-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-small"
                      onClick={() => {
                        onGoToHistory?.(entry.id);
                        onClose();
                      }}
                    >
                      Ir para esta posição
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )
        ) : null}

        {tab === 'stats' ? (
          <div className="stats-grid">
            <div className="stat-card">
              <span>Sessão atual</span>
              <strong data-testid="stat-current-session">{formatDuration(session.elapsedMs)}</strong>
            </div>
            <div className="stat-card">
              <span>Tempo total de leitura</span>
              <strong>{formatDuration(session.totalWithCurrentMs)}</strong>
            </div>
            <div className="stat-card">
              <span>Sessões registradas</span>
              <strong>{session.stats.sessionCount}</strong>
            </div>
            <div className="stat-card">
              <span>Média por sessão</span>
              <strong>{session.stats.averageSessionMs > 0 ? formatDuration(session.stats.averageSessionMs) : '—'}</strong>
            </div>
            <div className="stat-card stat-card-wide">
              <span>Tempo restante estimado</span>
              <strong data-testid="stat-remaining">
                {remainingMs === null ? 'Ainda sem dados suficientes' : formatDuration(remainingMs)}
              </strong>
              <small>
                {remainingMs === null
                  ? 'A estimativa aparece depois de alguns minutos de leitura com progresso registrado.'
                  : 'Calculado pela sua velocidade real de leitura neste livro.'}
              </small>
            </div>
            <div className="stat-card stat-card-wide">
              <span>Última leitura registrada</span>
              <strong>{session.stats.lastSessionAt ? formatDateTime(session.stats.lastSessionAt) : '—'}</strong>
              <small>
                Progresso atual: {formatPercent(currentPercent)} · {currentLabel}
              </small>
            </div>
            <div className="stat-card stat-card-wide stat-sessions-card">
              <span>Histórico de sessões</span>
              {session.sessions.length === 0 ? (
                <small>Nenhuma sessão anterior registrada. A sessão atual começa a contar agora.</small>
              ) : (
                <ul className="session-history-list">
                  {session.sessions.map((item) => (
                    <li key={item.id} className="session-history-item">
                      <span>{formatDateTime(item.endedAt)}</span>
                      <strong>{formatDuration(item.durationMs)}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </Sheet>
  );
}
