import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, CloudOff, RefreshCw, UploadCloud } from 'lucide-react';
import { ConfirmDialog } from './components/ConfirmDialog';
import { Spinner } from './components/Spinner';
import { ToastViewport } from './components/ToastViewport';
import {
  deleteBook,
  getFileBlob,
  getGlobalSettings,
  listBooks,
  listCollections,
  requestPersistentStorage,
  resetBookProgress,
  saveCollection,
  deleteCollection as deleteCollectionRecord,
  saveGlobalSettings,
  updateBook,
} from './db/database';
import { DataSheet } from './features/data/DataSheet';
import { describeError } from './features/import/errors';
import { importFile, MAX_IMPORT_FILE_BYTES } from './features/import/importService';
import { BookDetailsSheet } from './features/library/BookDetailsSheet';
import { ImportSheet } from './features/library/ImportSheet';
import { LibraryScreen } from './features/library/LibraryScreen';
import { ComicReader } from './features/reader/ComicReader';
import { EpubReader } from './features/reader/EpubReader';
import { PdfReader } from './features/reader/PdfReader';
import { flushActiveReader } from './features/reader/readerFlush';
import { useCoverUrls } from './hooks/useCoverUrls';
import { useOnline } from './hooks/useOnline';
import { useTheme } from './hooks/useTheme';
import { createId, downloadBlob, formatBytes, isStandaloneMode } from './lib/utils';
import { defaultGlobalSettings, normalizeGlobalSettings } from './lib/preferences';
import { UpdatePrompt } from './pwa/UpdatePrompt';
import type {
  BookRecord,
  CollectionRecord,
  GlobalReaderSettings,
  ImportQueueItem,
  ToastMessage,
  ToastTone,
} from './types';

interface ReaderSession {
  book: BookRecord;
  blob: Blob;
}

type PendingConfirm =
  | { kind: 'delete'; book: BookRecord }
  | { kind: 'restart'; book: BookRecord };

const ACCEPTED_IMPORT =
  '.pdf,.epub,.cbz,.cbr,application/pdf,application/epub+zip,application/vnd.comicbook+zip,application/vnd.comicbook-rar,application/x-cbz,application/x-cbr,application/zip,application/vnd.rar,application/x-rar-compressed';

const READER_LABELS: Record<BookRecord['format'], string> = {
  pdf: 'PDF',
  epub: 'EPUB',
  cbz: 'Quadrinhos CBZ',
  cbr: 'Quadrinhos CBR',
};

function hasFiles(event: DragEvent): boolean {
  const types = event.dataTransfer?.types;
  return Boolean(types && Array.from(types).includes('Files'));
}

export default function App() {
  const { preference: themePreference, resolved: resolvedTheme, setPreference: setThemePreference, toggle: toggleTheme } =
    useTheme();
  const online = useOnline();

  const [books, setBooks] = useState<BookRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [coverRevision, setCoverRevision] = useState(0);
  const [collections, setCollections] = useState<CollectionRecord[]>([]);
  const [globalSettings, setGlobalSettings] = useState<GlobalReaderSettings>(() => defaultGlobalSettings());

  const [reader, setReader] = useState<ReaderSession | null>(null);
  const readerRef = useRef<ReaderSession | null>(null);
  readerRef.current = reader;
  const [openingBookId, setOpeningBookId] = useState<string | null>(null);
  const openingRef = useRef(false);
  const closingRef = useRef(false);
  const popFallbackTimerRef = useRef<number | null>(null);

  const [detailsBookId, setDetailsBookId] = useState<string | null>(null);
  const [detailsBusy, setDetailsBusy] = useState<'download' | null>(null);

  const [dataOpen, setDataOpen] = useState(false);
  const [dataFocus, setDataFocus] = useState<'backup' | null>(null);

  const [importItems, setImportItems] = useState<ImportQueueItem[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  const importingRef = useRef(false);

  const [confirm, setConfirm] = useState<PendingConfirm | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastTimersRef = useRef<Map<string, number>>(new Map());

  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const coverUrls = useCoverUrls(books, coverRevision);

  const detailsBook = useMemo(
    () => (detailsBookId ? books.find((book) => book.id === detailsBookId) ?? null : null),
    [books, detailsBookId],
  );

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const notify = useCallback(
    (message: string, tone: ToastTone = 'info', duration = 4500) => {
      const id = createId();
      setToasts((current) => [...current.slice(-2), { id, message, tone, duration }]);
      if (duration > 0) {
        const timer = window.setTimeout(() => dismissToast(id), duration);
        toastTimersRef.current.set(id, timer);
      }
    },
    [dismissToast],
  );

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const refreshBooks = useCallback(async (resetCovers = false) => {
    try {
      const list = await listBooks();
      setBooks(list);
      setStorageError(null);
      if (resetCovers) setCoverRevision((value) => value + 1);
    } catch (error) {
      console.error('Falha ao ler o banco local', error);
      setStorageError(
        'Não foi possível acessar o armazenamento local deste navegador. Verifique se o modo privado ou alguma extensão está bloqueando o IndexedDB e tente novamente.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshBooks();
  }, [refreshBooks]);

  const refreshCollections = useCallback(async () => {
    try {
      setCollections(await listCollections());
    } catch {
      // As coleções são complementares; a biblioteca continua funcionando sem elas.
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void getGlobalSettings()
      .then((settings) => {
        if (!cancelled) setGlobalSettings(normalizeGlobalSettings(settings));
      })
      .catch(() => undefined);
    void listCollections()
      .then((list) => {
        if (!cancelled) setCollections(list);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const updateGlobalSettings = useCallback(async (patch: Partial<GlobalReaderSettings>) => {
    setGlobalSettings((current) => {
      const next = normalizeGlobalSettings({ ...current, ...patch });
      void saveGlobalSettings(next).catch(() => undefined);
      return next;
    });
  }, []);

  const handleToggleFavorite = useCallback(
    async (book: BookRecord) => {
      const nextFavorite = !book.favorite;
      try {
        const updated = await updateBook(book.id, { favorite: nextFavorite });
        if (updated) {
          setBooks((current) => current.map((item) => (item.id === book.id ? updated : item)));
        }
        notify(nextFavorite ? `"${book.title}" adicionado aos favoritos.` : `"${book.title}" removido dos favoritos.`, 'success', 3000);
      } catch {
        notify('Não foi possível atualizar os favoritos. Tente novamente.', 'error');
      }
    },
    [notify],
  );

  const handleCreateCollection = useCallback(
    async (name: string, bookId?: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const now = Date.now();
      const collection: CollectionRecord = {
        id: createId(),
        name: trimmed.slice(0, 80),
        bookIds: bookId ? [bookId] : [],
        createdAt: now,
        updatedAt: now,
      };
      try {
        await saveCollection(collection);
        setCollections((current) => [...current, collection]);
        notify(`Coleção "${collection.name}" criada.`, 'success', 3000);
      } catch {
        notify('Não foi possível criar a coleção. Tente novamente.', 'error');
      }
    },
    [notify],
  );

  const handleRenameCollection = useCallback(
    async (id: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const target = collections.find((item) => item.id === id);
      if (!target) return;
      const updated: CollectionRecord = { ...target, name: trimmed.slice(0, 80), updatedAt: Date.now() };
      try {
        await saveCollection(updated);
        setCollections((current) => current.map((item) => (item.id === id ? updated : item)));
      } catch {
        notify('Não foi possível renomear a coleção. Tente novamente.', 'error');
      }
    },
    [collections, notify],
  );

  const handleDeleteCollection = useCallback(
    async (id: string) => {
      try {
        await deleteCollectionRecord(id);
        setCollections((current) => current.filter((item) => item.id !== id));
      } catch {
        notify('Não foi possível excluir a coleção. Tente novamente.', 'error');
      }
    },
    [notify],
  );

  const handleToggleBookInCollection = useCallback(
    async (collectionId: string, bookId: string) => {
      const target = collections.find((item) => item.id === collectionId);
      if (!target) return;
      const has = target.bookIds.includes(bookId);
      const updated: CollectionRecord = {
        ...target,
        bookIds: has ? target.bookIds.filter((id) => id !== bookId) : [...target.bookIds, bookId],
        updatedAt: Date.now(),
      };
      try {
        await saveCollection(updated);
        setCollections((current) => current.map((item) => (item.id === collectionId ? updated : item)));
      } catch {
        notify('Não foi possível atualizar a coleção. Tente novamente.', 'error');
      }
    },
    [collections, notify],
  );

  // Enquanto o leitor está aberto, a biblioteca atrás não deve rolar.
  useEffect(() => {
    if (!reader) return;
    document.body.classList.add('no-scroll');
    return () => document.body.classList.remove('no-scroll');
  }, [reader]);

  // Pede armazenamento persistente uma vez por sessão, sem interromper a pessoa.
  useEffect(() => {
    void requestPersistentStorage();
  }, []);

  const closeImportSheet = useCallback(() => {
    if (importingRef.current) return;
    setImportOpen(false);
    setImportItems([]);
  }, []);

  // ------------------------------------------------------------------ Importação
  const startImport = useCallback(
    async (incoming: File[]) => {
      if (incoming.length === 0) return;
      if (importingRef.current) {
        notify('Aguarde a importação atual terminar antes de adicionar outros arquivos.', 'info');
        return;
      }
      if (readerRef.current) return;

      importingRef.current = true;
      const items: ImportQueueItem[] = incoming.map((file) => ({
        id: createId(),
        fileName: file.name || 'arquivo sem nome',
        size: file.size,
        status: 'pending',
        progress: 0,
      }));
      setImportItems(items);
      setImportOpen(true);

      // Pede armazenamento persistente na primeira importação (sem bloquear o fluxo).
      void requestPersistentStorage();

      let successCount = 0;
      let failureCount = 0;

      for (let index = 0; index < incoming.length; index += 1) {
        const file = incoming[index];
        const item = items[index];
        setImportItems((current) =>
          current.map((entry) =>
            entry.id === item.id
              ? { ...entry, status: 'processing', progress: 0.02, stage: 'Preparando arquivo…' }
              : entry,
          ),
        );
        try {
          if (file.size > MAX_IMPORT_FILE_BYTES) {
            throw new Error(
              `"${item.fileName}" tem ${formatBytes(file.size)} e ultrapassa o limite de 1 GB por arquivo.`,
            );
          }
          const book = await importFile(file, {
            onProgress: (fraction, stage) => {
              setImportItems((current) =>
                current.map((entry) =>
                  entry.id === item.id ? { ...entry, progress: fraction, stage } : entry,
                ),
              );
            },
          });
          successCount += 1;
          setImportItems((current) =>
            current.map((entry) =>
              entry.id === item.id
                ? { ...entry, status: 'done', progress: 1, stage: undefined, bookId: book.id }
                : entry,
            ),
          );
        } catch (error) {
          failureCount += 1;
          const message = describeError(error, 'Não foi possível importar este arquivo. Ele pode estar corrompido.');
          setImportItems((current) =>
            current.map((entry) =>
              entry.id === item.id
                ? { ...entry, status: 'error', error: message, stage: undefined }
                : entry,
            ),
          );
        }
      }

      importingRef.current = false;
      if (successCount > 0) {
        await refreshBooks();
      }
      if (successCount > 0 && failureCount === 0) {
        notify(
          successCount === 1 ? 'Livro adicionado à sua estante.' : `${successCount} livros adicionados à sua estante.`,
          'success',
        );
      }
    },
    [notify, refreshBooks],
  );

  const handleFilesSelected = useCallback(
    (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      void startImport(Array.from(fileList));
    },
    [startImport],
  );

  const openFilePicker = useCallback(() => {
    if (importingRef.current) {
      notify('A importação atual ainda está em andamento. Aguarde para adicionar mais livros.', 'info');
      return;
    }
    fileInputRef.current?.click();
  }, [notify]);

  // Arrastar e soltar arquivos (computador).
  useEffect(() => {
    const onDragEnter = (event: DragEvent) => {
      if (!hasFiles(event) || readerRef.current || dataOpen) return;
      event.preventDefault();
      dragDepthRef.current += 1;
      setDragActive(true);
    };
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event) || readerRef.current || dataOpen) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = importingRef.current ? 'none' : 'copy';
    };
    const onDragLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setDragActive(false);
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event) || readerRef.current || dataOpen) return;
      event.preventDefault();
      dragDepthRef.current = 0;
      setDragActive(false);
      const files = event.dataTransfer?.files;
      if (files && files.length > 0) void startImport(Array.from(files));
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [dataOpen, startImport]);

  // ------------------------------------------------------------------ Leitor
  const finalizeCloseReader = useCallback(async () => {
    if (closingRef.current) return;
    closingRef.current = true;
    try {
      await flushActiveReader();
      setReader(null);
      await refreshBooks();
    } finally {
      closingRef.current = false;
      if (popFallbackTimerRef.current !== null) {
        window.clearTimeout(popFallbackTimerRef.current);
        popFallbackTimerRef.current = null;
      }
    }
  }, [refreshBooks]);

  const requestCloseReader = useCallback(() => {
    if (window.history.state && (window.history.state as { estanteReader?: boolean }).estanteReader) {
      // O evento popstate chama finalizeCloseReader; o temporizador cobre navegadores
      // que não disparam popstate (ex.: histórico bloqueado por iframe de teste).
      if (popFallbackTimerRef.current !== null) window.clearTimeout(popFallbackTimerRef.current);
      popFallbackTimerRef.current = window.setTimeout(() => {
        popFallbackTimerRef.current = null;
        void finalizeCloseReader();
      }, 320);
      window.history.back();
    } else {
      void finalizeCloseReader();
    }
  }, [finalizeCloseReader]);

  useEffect(() => {
    if (!reader) return;
    const onPopState = () => {
      if (popFallbackTimerRef.current !== null) {
        window.clearTimeout(popFallbackTimerRef.current);
        popFallbackTimerRef.current = null;
      }
      void finalizeCloseReader();
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      if (popFallbackTimerRef.current !== null) {
        window.clearTimeout(popFallbackTimerRef.current);
        popFallbackTimerRef.current = null;
      }
    };
  }, [reader, finalizeCloseReader]);

  const handleOpenBook = useCallback(
    async (book: BookRecord) => {
      if (openingRef.current || readerRef.current) return;
      if (importingRef.current) {
        notify('Aguarde a importação terminar para abrir um livro.', 'info');
        return;
      }
      openingRef.current = true;
      setOpeningBookId(book.id);
      try {
        const blob = await getFileBlob(book.id);
        if (!blob) {
          notify(
            'O arquivo deste livro não foi encontrado no armazenamento local. Restaure um backup ou importe o arquivo novamente.',
            'error',
            7000,
          );
          await refreshBooks(true);
          return;
        }
        const now = Date.now();
        let latest: BookRecord | undefined;
        try {
          latest = await updateBook(book.id, { lastOpenedAt: now });
        } catch {
          latest = undefined;
        }
        const sessionBook: BookRecord = latest ?? { ...book, lastOpenedAt: now };
        setBooks((current) => current.map((item) => (item.id === book.id ? sessionBook : item)));
        setDetailsBookId(null);
        setDataOpen(false);
        setDataFocus(null);
        window.history.pushState(
          { ...(typeof window.history.state === 'object' && window.history.state ? window.history.state : {}), estanteReader: true },
          '',
        );
        setReader({ book: sessionBook, blob });
      } catch (error) {
        console.error('Falha ao abrir livro', error);
        notify('Não foi possível abrir este livro. Verifique o armazenamento do dispositivo e tente novamente.', 'error', 7000);
      } finally {
        openingRef.current = false;
        setOpeningBookId(null);
      }
    },
    [notify, refreshBooks],
  );

  // ------------------------------------------------------------------ Detalhes
  const handleDownloadBook = useCallback(
    async (book: BookRecord) => {
      if (detailsBusy) return;
      setDetailsBusy('download');
      try {
        const blob = await getFileBlob(book.id);
        if (!blob) {
          notify('O arquivo original deste livro não está mais disponível no armazenamento local.', 'error', 6500);
          return;
        }
        downloadBlob(blob, book.fileName);
        notify(`Download de "${book.title}" iniciado.`, 'success');
      } catch {
        notify('Não foi possível preparar o download do arquivo original.', 'error', 6500);
      } finally {
        setDetailsBusy(null);
      }
    },
    [detailsBusy, notify],
  );

  const handleConfirmAction = useCallback(async () => {
    if (!confirm || confirmBusy) return;
    setConfirmBusy(true);
    try {
      if (confirm.kind === 'delete') {
        const { book } = confirm;
        await deleteBook(book.id);
        setBooks((current) => current.filter((item) => item.id !== book.id));
        void refreshCollections();
        if (detailsBookId === book.id) setDetailsBookId(null);
        setConfirm(null);
        notify(`"${book.title}" foi excluído da sua estante.`, 'success', 5000);
      } else {
        const { book } = confirm;
        const updated = await resetBookProgress(book.id);
        if (updated) {
          setBooks((current) => current.map((item) => (item.id === book.id ? updated : item)));
        } else {
          await refreshBooks();
        }
        setConfirm(null);
        notify(`O progresso de "${book.title}" foi reiniciado. A leitura começará do início.`, 'success', 5000);
      }
    } catch (error) {
      console.error('Falha na ação de confirmação', error);
      notify(
        confirm.kind === 'delete'
          ? 'Não foi possível excluir o livro. Tente novamente.'
          : 'Não foi possível reiniciar o progresso. Tente novamente.',
        'error',
        6500,
      );
    } finally {
      setConfirmBusy(false);
    }
  }, [confirm, confirmBusy, detailsBookId, notify, refreshBooks, refreshCollections]);

  const handleLibraryChanged = useCallback(
    async (resetCovers = false) => {
      setDetailsBookId(null);
      await refreshBooks(resetCovers);
    },
    [refreshBooks],
  );

  const closeDataSheet = useCallback(() => {
    setDataOpen(false);
    setDataFocus(null);
  }, []);

  const openDataSheet = useCallback((focus?: 'backup') => {
    setDataFocus(focus ?? null);
    setDataOpen(true);
  }, []);

  const handleAddBook = useCallback(() => {
    if (readerRef.current) return;
    openFilePicker();
  }, [openFilePicker]);

  const readerNode = useMemo(() => {
    if (!reader) return null;
    const { book, blob } = reader;
    const shared = {
      book,
      blob,
      onExit: requestCloseReader,
      globalSettings,
      onUpdateGlobalSettings: updateGlobalSettings,
    };
    if (book.format === 'pdf') return <PdfReader key={book.id} {...shared} />;
    if (book.format === 'epub') return <EpubReader key={book.id} {...shared} />;
    return <ComicReader key={book.id} {...shared} />;
  }, [reader, requestCloseReader, globalSettings, updateGlobalSettings]);

  // ------------------------------------------------------------------ Render
  return (
    <>
      <div className={`app-root ${reader ? 'has-reader' : ''}`} inert={reader ? true : undefined}>
        <LibraryScreen
          books={books}
          coverUrls={coverUrls}
          loading={loading}
          resolvedTheme={resolvedTheme}
          onToggleTheme={toggleTheme}
          onOpenBook={(book) => void handleOpenBook(book)}
          onOpenDetails={(book) => setDetailsBookId(book.id)}
          onAddBook={handleAddBook}
          onOpenData={openDataSheet}
          collections={collections}
          onToggleFavorite={(book) => void handleToggleFavorite(book)}
          onCreateCollection={(name) => void handleCreateCollection(name)}
          onRenameCollection={(id, name) => void handleRenameCollection(id, name)}
          onDeleteCollection={(id) => void handleDeleteCollection(id)}
        />

        {storageError ? (
          <div className="storage-error-layer" role="alert">
            <div className="storage-error-card">
              <span className="reader-error-icon" aria-hidden="true">
                <CloudOff size={28} />
              </span>
              <h2>Não foi possível abrir sua estante</h2>
              <p>{storageError}</p>
              <button type="button" className="btn btn-primary" onClick={() => void refreshBooks()}>
                <RefreshCw size={17} aria-hidden="true" />
                Tentar novamente
              </button>
            </div>
          </div>
        ) : null}

        <input
          ref={fileInputRef}
          type="file"
          className="sr-only"
          accept={ACCEPTED_IMPORT}
          multiple
          tabIndex={-1}
          onChange={(event) => {
            handleFilesSelected(event.target.files);
            event.target.value = '';
          }}
          data-testid="file-input"
          aria-hidden="true"
        />

        {!online ? (
          <div className="offline-pill" role="status">
            <CloudOff size={14} aria-hidden="true" />
            Modo offline ativo
          </div>
        ) : null}
      </div>

      <UpdatePrompt />

      {detailsBook && !reader ? (
        <BookDetailsSheet
          book={detailsBook}
          coverUrl={coverUrls[detailsBook.id]}
          busyAction={detailsBusy}
          onClose={() => setDetailsBookId(null)}
          onRead={(book) => void handleOpenBook(book)}
          onRestart={(book) => setConfirm({ kind: 'restart', book })}
          onDownload={(book) => void handleDownloadBook(book)}
          onDelete={(book) => setConfirm({ kind: 'delete', book })}
          collections={collections}
          onToggleFavorite={(book) => void handleToggleFavorite(book)}
          onCreateCollection={(name, bookId) => void handleCreateCollection(name, bookId)}
          onToggleBookInCollection={(collectionId, bookId) =>
            void handleToggleBookInCollection(collectionId, bookId)
          }
        />
      ) : null}

      <DataSheet
        open={dataOpen}
        focusSection={dataFocus}
        bookCount={books.length}
        themePreference={themePreference}
        onThemeChange={setThemePreference}
        onClose={closeDataSheet}
        onLibraryChanged={handleLibraryChanged}
        notify={notify}
      />

      {importOpen && importItems.length > 0 ? (
        <ImportSheet items={importItems} onClose={closeImportSheet} />
      ) : null}

      {dragActive ? (
        <div className="drop-overlay" aria-hidden="true">
          <div className="drop-card">
            <span className="drop-icon">
              <UploadCloud size={34} />
            </span>
            <strong>Solte os livros para adicionar à estante</strong>
            <span>PDF, EPUB, CBZ ou CBR · processados somente neste dispositivo</span>
          </div>
        </div>
      ) : null}

      {openingBookId ? (
        <div className="opening-overlay" role="status" aria-live="polite">
          <div className="opening-card">
            <span className="opening-icon" aria-hidden="true">
              <BookOpen size={22} />
            </span>
            <Spinner size={22} label={`Abrindo ${READER_LABELS[books.find((b) => b.id === openingBookId)?.format ?? 'pdf']}…`} />
          </div>
        </div>
      ) : null}

      {readerNode ? <div className="reader-overlay">{readerNode}</div> : null}

      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.kind === 'delete' ? 'Excluir este livro?' : 'Recomeçar a leitura?'}
        message={
          confirm?.kind === 'delete'
            ? `"${confirm.book.title}" e seu progresso serão removidos permanentemente deste dispositivo. O arquivo original não será alterado fora do aplicativo. Esta ação não pode ser desfeita.`
            : confirm
              ? `O progresso salvo de "${confirm.book.title}" será apagado e a leitura começará do início. As preferências de leitura serão mantidas.`
              : ''
        }
        confirmLabel={confirm?.kind === 'delete' ? 'Excluir livro' : 'Recomeçar do início'}
        cancelLabel={confirm?.kind === 'delete' ? 'Manter livro' : 'Cancelar'}
        danger={confirm?.kind === 'delete'}
        busy={confirmBusy}
        onConfirm={() => void handleConfirmAction()}
        onCancel={() => {
          if (!confirmBusy) setConfirm(null);
        }}
      />

      <ToastViewport toasts={toasts} onDismiss={dismissToast} />
      <span className="sr-only" aria-live="polite">
        {isStandaloneMode() ? 'Aplicativo instalado' : ''}
      </span>
    </>
  );
}
