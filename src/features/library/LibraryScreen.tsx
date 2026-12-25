import { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  BookOpen,
  Check,
  ChevronDown,
  Database,
  Moon,
  MoreVertical,
  Plus,
  Search,
  Share,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import type { BookFormat, BookRecord } from '../../types';
import { FORMAT_LABELS } from '../../types';
import { formatDate, formatPercent } from '../../lib/utils';
import { BookCover } from './BookCover';
import {
  filterBooks,
  formatFilterLabel,
  hasStarted,
  isFinished,
  isInProgress,
  progressFraction,
  type FormatFilter,
  type SortOption,
} from './libraryUtils';

interface LibraryScreenProps {
  books: BookRecord[];
  coverUrls: Record<string, string>;
  loading: boolean;
  resolvedTheme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenBook: (book: BookRecord) => void;
  onOpenDetails: (book: BookRecord) => void;
  onAddBook: () => void;
  onOpenData: (focus?: 'backup') => void;
}

const INSTALL_TIP_KEY = 'estante-install-tip-dismissed';
const FORMATS: BookFormat[] = ['pdf', 'epub', 'cbz', 'cbr'];

function isInstallTipVisible(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent;
  const iOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!iOS) return false;
  const standalone =
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches === true;
  if (standalone) return false;
  try {
    return window.localStorage.getItem(INSTALL_TIP_KEY) !== '1';
  } catch {
    return true;
  }
}

function progressLabel(book: BookRecord): string {
  if (isFinished(book)) return 'Concluído';
  if (hasStarted(book)) return `${formatPercent(progressFraction(book))} lido`;
  return 'Não iniciado';
}

function BookCard({
  book,
  coverUrl,
  onOpen,
  onDetails,
}: {
  book: BookRecord;
  coverUrl?: string;
  onOpen: (book: BookRecord) => void;
  onDetails: (book: BookRecord) => void;
}) {
  const fraction = progressFraction(book);
  const finished = isFinished(book);
  const started = hasStarted(book);
  return (
    <article className="book-card" data-testid="book-card" data-book-id={book.id} data-format={book.format}>
      <button
        type="button"
        className="book-card-open"
        onClick={() => onOpen(book)}
        aria-label={`Abrir e ler ${book.title}${book.author ? `, de ${book.author}` : ''}`}
      >
        <div className="book-card-cover">
          <BookCover book={book} coverUrl={coverUrl} />
          <span className="format-chip">{FORMAT_LABELS[book.format]}</span>
          {finished ? (
            <span className="finished-chip" title="Leitura concluída">
              <Check size={13} strokeWidth={3} aria-hidden="true" />
              Lido
            </span>
          ) : null}
        </div>
        <div className="book-card-meta">
          <h3 className="book-card-title">{book.title}</h3>
          <p className="book-card-author">{book.author || 'Autor não informado'}</p>
          <div className="book-card-progress-label">
            <span>{progressLabel(book)}</span>
            <span>{started ? formatPercent(fraction) : ''}</span>
          </div>
          <div
            className={`progress-track ${finished ? 'is-complete' : ''}`}
            role="progressbar"
            aria-label={`Progresso de leitura de ${book.title}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(fraction * 100)}
          >
            <span style={{ width: `${Math.round(fraction * 100)}%` }} />
          </div>
        </div>
      </button>
      <button
        type="button"
        className="book-menu-btn"
        onClick={() => onDetails(book)}
        aria-label={`Detalhes e opções de ${book.title}`}
      >
        <MoreVertical size={18} aria-hidden="true" />
      </button>
    </article>
  );
}

function ContinueCard({
  book,
  coverUrl,
  onOpen,
}: {
  book: BookRecord;
  coverUrl?: string;
  onOpen: (book: BookRecord) => void;
}) {
  const fraction = progressFraction(book);
  return (
    <button
      type="button"
      className="continue-card"
      onClick={() => onOpen(book)}
      aria-label={`Continuar lendo ${book.title}, ${formatPercent(fraction)} concluído`}
      data-testid="continue-card"
    >
      <div className="continue-cover">
        <BookCover book={book} coverUrl={coverUrl} />
      </div>
      <div className="continue-meta">
        <h3>{book.title}</h3>
        <p>{book.author || 'Autor não informado'}</p>
      </div>
      <div className="continue-progress">
        <div className="progress-track">
          <span style={{ width: `${Math.round(fraction * 100)}%` }} />
        </div>
        <span>{formatPercent(fraction)}</span>
      </div>
    </button>
  );
}

function RecentCard({
  book,
  coverUrl,
  onOpen,
}: {
  book: BookRecord;
  coverUrl?: string;
  onOpen: (book: BookRecord) => void;
}) {
  return (
    <button
      type="button"
      className="recent-card"
      onClick={() => onOpen(book)}
      aria-label={`Ler ${book.title}`}
    >
      <div className="recent-cover">
        <BookCover book={book} coverUrl={coverUrl} />
      </div>
      <h3>{book.title}</h3>
      <p>
        {FORMAT_LABELS[book.format]} · {formatDate(book.addedAt)}
      </p>
    </button>
  );
}

function SkeletonGrid() {
  return (
    <div className="book-grid" aria-hidden="true">
      {Array.from({ length: 6 }).map((_, index) => (
        <div className="book-skeleton" key={index}>
          <div className="skeleton skeleton-cover" />
          <div className="skeleton skeleton-line" />
          <div className="skeleton skeleton-line short" />
        </div>
      ))}
    </div>
  );
}

function EmptyLibrary({ onAddBook, onRestore }: { onAddBook: () => void; onRestore: () => void }) {
  return (
    <section className="empty-state" aria-labelledby="empty-title">
      <div className="empty-art" aria-hidden="true">
        <div className="empty-book empty-book-back">
          <BookOpen size={26} />
        </div>
        <div className="empty-book empty-book-mid">
          <span>PDF</span>
        </div>
        <div className="empty-book empty-book-front">
          <span className="empty-book-brand">Estante</span>
          <span className="empty-book-rule" />
          <BookOpen size={32} />
          <span className="empty-book-caption">Sua próxima leitura</span>
        </div>
        <div className="empty-shelf" />
      </div>
      <span className="eyebrow">Comece sua estante</span>
      <h1 id="empty-title">Sua biblioteca, sempre com você.</h1>
      <p className="empty-description">
        Importe seus livros em PDF, EPUB, CBZ ou CBR. Eles ficam salvos neste dispositivo, com progresso
        automático e leitura offline.
      </p>
      <div className="empty-actions">
        <button type="button" className="btn btn-primary btn-large" onClick={onAddBook}>
          <Plus size={20} aria-hidden="true" />
          Adicionar livro
        </button>
        <button type="button" className="btn btn-secondary btn-large" onClick={onRestore}>
          Restaurar backup
        </button>
      </div>
      <ul className="empty-features">
        <li>
          <ShieldCheck size={17} aria-hidden="true" />
          Arquivos só neste dispositivo
        </li>
        <li>
          <BookOpen size={17} aria-hidden="true" />
          Continue de onde parou
        </li>
        <li>
          <Check size={17} aria-hidden="true" />
          Funciona sem internet
        </li>
      </ul>
    </section>
  );
}

export function LibraryScreen({
  books,
  coverUrls,
  loading,
  resolvedTheme,
  onToggleTheme,
  onOpenBook,
  onOpenDetails,
  onAddBook,
  onOpenData,
}: LibraryScreenProps) {
  const [search, setSearch] = useState('');
  const [formatFilter, setFormatFilter] = useState<FormatFilter>('all');
  const [sort, setSort] = useState<SortOption>('recent');
  const [showInstallTip, setShowInstallTip] = useState<boolean>(() => isInstallTipVisible());

  const filtering = search.trim().length > 0 || formatFilter !== 'all';

  const continueBooks = useMemo(
    () =>
      books
        .filter(isInProgress)
        .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0) || b.addedAt - a.addedAt),
    [books],
  );
  const recentBooks = useMemo(
    () => [...books].sort((a, b) => b.addedAt - a.addedAt).slice(0, 6),
    [books],
  );
  const visibleBooks = useMemo(
    () => filterBooks(books, search, formatFilter, sort),
    [books, search, formatFilter, sort],
  );

  const dismissInstallTip = () => {
    setShowInstallTip(false);
    try {
      window.localStorage.setItem(INSTALL_TIP_KEY, '1');
    } catch {
      // A dica apenas reaparecerá na próxima sessão.
    }
  };

  const clearFilters = () => {
    setSearch('');
    setFormatFilter('all');
  };

  const hasBooks = books.length > 0;

  return (
    <div className="library-screen">
      <header className="app-header">
        <div className="header-inner">
          <button
            type="button"
            className="brand"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            aria-label="Estante — voltar ao início"
          >
            <span className="brand-mark" aria-hidden="true">
              <BookOpen size={21} strokeWidth={2.2} />
            </span>
            <span className="brand-text">
              <strong>Estante</strong>
              <small>Biblioteca digital</small>
            </span>
          </button>
          <div className="header-actions">
            <button
              type="button"
              className="icon-btn"
              onClick={onToggleTheme}
              aria-label={resolvedTheme === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro'}
              title={resolvedTheme === 'dark' ? 'Tema claro' : 'Tema escuro'}
            >
              {resolvedTheme === 'dark' ? <Sun size={20} aria-hidden="true" /> : <Moon size={20} aria-hidden="true" />}
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => onOpenData()}
              aria-label="Dados, backup e configurações"
              title="Dados e configurações"
              data-testid="open-data"
            >
              <Database size={20} aria-hidden="true" />
            </button>
            <button type="button" className="btn btn-primary add-desktop" onClick={onAddBook}>
              <Plus size={18} aria-hidden="true" />
              Adicionar livro
            </button>
          </div>
        </div>
      </header>

      <main className="library-main">
        {showInstallTip ? (
          <aside className="install-tip" aria-label="Dica de instalação no iPhone">
            <span className="install-tip-icon" aria-hidden="true">
              <Share size={20} />
            </span>
            <div className="install-tip-copy">
              <strong>Instale o Estante no seu iPhone</strong>
              <p>
                No Safari, toque em Compartilhar e escolha <b>Adicionar à Tela de Início</b>.
              </p>
            </div>
            <button type="button" className="icon-btn subtle" onClick={dismissInstallTip} aria-label="Dispensar dica">
              <X size={18} aria-hidden="true" />
            </button>
          </aside>
        ) : null}

        {loading ? (
          <div className="library-loading">
            <SkeletonGrid />
          </div>
        ) : !hasBooks ? (
          <EmptyLibrary onAddBook={onAddBook} onRestore={() => onOpenData('backup')} />
        ) : (
          <>
            <div className="library-intro">
              <div>
                <span className="eyebrow">Minha biblioteca</span>
                <h1>O que vamos ler hoje?</h1>
              </div>
              <p className="library-count">
                {books.length} {books.length === 1 ? 'livro' : 'livros'} na sua estante
              </p>
            </div>

            <section className="library-controls" aria-label="Busca, filtros e ordenação">
              <div className="search-box">
                <Search size={19} aria-hidden="true" />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Buscar por título ou autor"
                  aria-label="Buscar por título ou autor"
                  enterKeyHint="search"
                  autoComplete="off"
                  data-testid="search-input"
                />
                {search ? (
                  <button type="button" className="search-clear" onClick={() => setSearch('')} aria-label="Limpar busca">
                    <X size={16} aria-hidden="true" />
                  </button>
                ) : null}
              </div>
              <div className="controls-row">
                <div className="filter-chips" role="group" aria-label="Filtrar por formato">
                  {(['all', ...FORMATS] as FormatFilter[]).map((format) => (
                    <button
                      key={format}
                      type="button"
                      className={`filter-chip ${formatFilter === format ? 'is-active' : ''}`}
                      onClick={() => setFormatFilter(format)}
                      aria-pressed={formatFilter === format}
                    >
                      {formatFilterLabel(format)}
                    </button>
                  ))}
                </div>
                <label className="sort-control">
                  <ArrowUpDown size={15} aria-hidden="true" />
                  <span className="sr-only">Ordenar por</span>
                  <select
                    value={sort}
                    onChange={(event) => setSort(event.target.value as SortOption)}
                    aria-label="Ordenar biblioteca"
                    data-testid="sort-select"
                  >
                    <option value="recent">Adicionados recentemente</option>
                    <option value="title">Título (A–Z)</option>
                    <option value="author">Autor (A–Z)</option>
                    <option value="lastOpened">Último acesso</option>
                  </select>
                  <ChevronDown size={15} aria-hidden="true" className="sort-chevron" />
                </label>
              </div>
            </section>

            {!filtering && continueBooks.length > 0 ? (
              <section className="shelf-section" aria-labelledby="continue-heading">
                <div className="section-heading">
                  <div>
                    <h2 id="continue-heading">Continuar lendo</h2>
                    <p>Retome exatamente de onde você parou.</p>
                  </div>
                </div>
                <div className="continue-row">
                  {continueBooks.map((book) => (
                    <ContinueCard key={book.id} book={book} coverUrl={coverUrls[book.id]} onOpen={onOpenBook} />
                  ))}
                </div>
              </section>
            ) : null}

            {!filtering && recentBooks.length > 0 ? (
              <section className="shelf-section" aria-labelledby="recent-heading">
                <div className="section-heading">
                  <div>
                    <h2 id="recent-heading">Adicionados recentemente</h2>
                    <p>Os livros que chegaram por último à sua estante.</p>
                  </div>
                </div>
                <div className="recent-row">
                  {recentBooks.map((book) => (
                    <RecentCard key={book.id} book={book} coverUrl={coverUrls[book.id]} onOpen={onOpenBook} />
                  ))}
                </div>
              </section>
            ) : null}

            <section className="shelf-section" aria-labelledby="all-books-heading">
              <div className="section-heading">
                <div>
                  <h2 id="all-books-heading">{filtering ? 'Resultados' : 'Minha biblioteca'}</h2>
                  <p>
                    {filtering
                      ? `${visibleBooks.length} ${visibleBooks.length === 1 ? 'livro encontrado' : 'livros encontrados'}`
                      : 'Toque em uma capa para começar ou continuar a leitura.'}
                  </p>
                </div>
              </div>

              {visibleBooks.length === 0 ? (
                <div className="no-results">
                  <span className="no-results-icon" aria-hidden="true">
                    <Search size={24} />
                  </span>
                  <h3>Nenhum livro encontrado</h3>
                  <p>Tente outro termo de busca ou remova os filtros de formato.</p>
                  <button type="button" className="btn btn-secondary" onClick={clearFilters}>
                    Limpar busca e filtros
                  </button>
                </div>
              ) : (
                <div className="book-grid" data-testid="book-grid">
                  {visibleBooks.map((book) => (
                    <BookCard
                      key={book.id}
                      book={book}
                      coverUrl={coverUrls[book.id]}
                      onOpen={onOpenBook}
                      onDetails={onOpenDetails}
                    />
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </main>

      <button type="button" className="add-fab" onClick={onAddBook} aria-label="Adicionar livro">
        <Plus size={22} aria-hidden="true" />
        <span>Adicionar livro</span>
      </button>
    </div>
  );
}
