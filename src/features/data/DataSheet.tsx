import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  CloudOff,
  DatabaseBackup,
  Download,
  HardDrive,
  Info,
  Monitor,
  Moon,
  Share,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Sheet } from '../../components/Sheet';
import {
  clearLibrary,
  getStorageInfo,
  requestPersistentStorage,
  type StorageInfo,
} from '../../db/database';
import { useOnline } from '../../hooks/useOnline';
import type { ThemePreference } from '../../hooks/useTheme';
import { downloadBlob, formatBytes, formatPercent, isIosDevice, isStandaloneMode } from '../../lib/utils';
import type { ToastTone } from '../../types';
import {
  buildFullBackup,
  buildProgressBackup,
  inspectBackupFile,
  restoreBackup,
  type RestoreMode,
  type RestoreSummary,
} from '../backup/backupService';
import { describeError } from '../import/errors';

interface DataSheetProps {
  open: boolean;
  focusSection?: 'backup' | null;
  bookCount: number;
  themePreference: ThemePreference;
  onThemeChange: (preference: ThemePreference) => void;
  onClose: () => void;
  onLibraryChanged: (resetCovers?: boolean) => Promise<void> | void;
  notify: (message: string, tone?: ToastTone, duration?: number) => void;
}

interface PendingRestore {
  file: File;
  kind: 'full' | 'progress';
  bookCount: number;
}

interface ExportProgress {
  fraction: number;
  stage: string;
}

type BusyKind = null | 'full' | 'progress' | 'inspect' | 'restore' | 'clear';

function RestoreDialog({
  pending,
  existingBookCount,
  busy,
  onCancel,
  onRestore,
}: {
  pending: PendingRestore;
  existingBookCount: number;
  busy: boolean;
  onCancel: () => void;
  onRestore: (mode: RestoreMode) => void;
}) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const onCancelRef = useRef(onCancel);
  const busyRef = useRef(busy);
  onCancelRef.current = onCancel;
  busyRef.current = busy;

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const timer = window.setTimeout(() => cancelRef.current?.focus({ preventScroll: true }), 30);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) {
        event.preventDefault();
        onCancelRef.current();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKeyDown);
      previous?.focus?.({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div className="confirm-layer">
      <div className="confirm-backdrop" />
      <div
        ref={cardRef}
        className="confirm-card restore-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="restore-dialog-title"
        aria-describedby="restore-dialog-desc"
      >
        <div className="confirm-icon" aria-hidden="true">
          <DatabaseBackup size={22} />
        </div>
        <h2 id="restore-dialog-title">
          {pending.kind === 'full' ? 'Restaurar backup completo' : 'Aplicar backup de progresso'}
        </h2>
        {pending.kind === 'full' ? (
          <>
            <p id="restore-dialog-desc">
              O backup contém <b>{pending.bookCount} {pending.bookCount === 1 ? 'livro' : 'livros'}</b>. Escolha
              como deseja restaurar:
            </p>
            <div className="restore-options">
              <button
                type="button"
                className="restore-option"
                disabled={busy}
                onClick={() => onRestore('merge')}
              >
                <span className="restore-option-icon" aria-hidden="true">
                  <Download size={19} />
                </span>
                <span>
                  <strong>Adicionar à biblioteca</strong>
                  <small>Mantém os livros atuais e adiciona os que ainda não existem.</small>
                </span>
              </button>
              <button
                type="button"
                className="restore-option is-danger"
                disabled={busy}
                onClick={() => onRestore('replace')}
                data-testid="restore-replace"
              >
                <span className="restore-option-icon" aria-hidden="true">
                  <Trash2 size={19} />
                </span>
                <span>
                  <strong>Substituir biblioteca atual</strong>
                  <small>
                    Apaga os {existingBookCount} {existingBookCount === 1 ? 'livro atual' : 'livros atuais'} e o
                    progresso antes de restaurar.
                  </small>
                </span>
              </button>
            </div>
          </>
        ) : (
          <>
            <p id="restore-dialog-desc">
              O progresso e as preferências de leitura de <b>{pending.bookCount} {pending.bookCount === 1 ? 'livro' : 'livros'}</b>{' '}
              serão aplicados aos livros correspondentes já presentes nesta biblioteca. Livros ausentes serão
              ignorados.
            </p>
            <div className="restore-options">
              <button
                type="button"
                className="restore-option"
                disabled={busy}
                onClick={() => onRestore('merge')}
                data-testid="restore-progress"
              >
                <span className="restore-option-icon" aria-hidden="true">
                  <CheckCircle2 size={19} />
                </span>
                <span>
                  <strong>Aplicar progresso</strong>
                  <small>Atualiza a página, a posição e as preferências de leitura.</small>
                </span>
              </button>
            </div>
          </>
        )}
        <div className="confirm-actions">
          <button
            ref={cancelRef}
            type="button"
            className="btn btn-secondary"
            onClick={onCancel}
            disabled={busy}
          >
            Cancelar
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Section({
  id,
  icon,
  title,
  description,
  children,
  sectionRef,
}: {
  id: string;
  icon: ReactNode;
  title: string;
  description?: string;
  children: ReactNode;
  sectionRef?: React.Ref<HTMLElement>;
}) {
  return (
    <section className="data-section" id={id} ref={sectionRef} aria-labelledby={`${id}-title`}>
      <div className="data-section-head">
        <span className="data-section-icon" aria-hidden="true">
          {icon}
        </span>
        <div>
          <h3 id={`${id}-title`}>{title}</h3>
          {description ? <p>{description}</p> : null}
        </div>
      </div>
      <div className="data-section-body">{children}</div>
    </section>
  );
}

export function DataSheet({
  open,
  focusSection,
  bookCount,
  themePreference,
  onThemeChange,
  onClose,
  onLibraryChanged,
  notify,
}: DataSheetProps) {
  const online = useOnline();
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [busy, setBusy] = useState<BusyKind>(null);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [pendingRestore, setPendingRestore] = useState<PendingRestore | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const backupSectionRef = useRef<HTMLElement | null>(null);
  const isBusy = busy !== null;
  const ios = isIosDevice();
  const standalone = isStandaloneMode();

  const loadStorage = useCallback(async () => {
    try {
      setStorage(await getStorageInfo());
    } catch {
      setStorage(null);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      setExportProgress(null);
      setPendingRestore(null);
      setConfirmClear(false);
      return;
    }
    void loadStorage();
  }, [open, loadStorage]);

  useEffect(() => {
    if (!open || focusSection !== 'backup') return;
    const timer = window.setTimeout(() => {
      backupSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [open, focusSection]);

  const handlePersistRequest = async () => {
    if (isBusy) return;
    setBusy('clear');
    try {
      const granted = await requestPersistentStorage();
      await loadStorage();
      notify(
        granted
          ? 'Armazenamento persistente ativado neste navegador.'
          : 'O navegador não concedeu armazenamento persistente. Mantenha backups regulares.',
        granted ? 'success' : 'info',
      );
    } finally {
      setBusy(null);
    }
  };

  const handleExport = async (kind: 'full' | 'progress') => {
    if (isBusy) return;
    if (bookCount === 0) {
      notify('Sua biblioteca está vazia. Adicione livros antes de exportar um backup.', 'info');
      return;
    }
    setBusy(kind === 'full' ? 'full' : 'progress');
    setExportProgress({ fraction: 0, stage: kind === 'full' ? 'Preparando backup…' : 'Gerando arquivo…' });
    try {
      const result =
        kind === 'full'
          ? await buildFullBackup((fraction, stage) => setExportProgress({ fraction, stage }))
          : await buildProgressBackup();
      downloadBlob(result.blob, result.fileName);
      notify(
        kind === 'full'
          ? `Backup completo gerado com ${result.bookCount} ${result.bookCount === 1 ? 'livro' : 'livros'}.`
          : `Backup de progresso gerado com ${result.bookCount} ${result.bookCount === 1 ? 'livro' : 'livros'}.`,
        'success',
        6000,
      );
      if (result.missingFiles > 0) {
        notify(
          `${result.missingFiles} ${result.missingFiles === 1 ? 'arquivo ausente não foi incluído' : 'arquivos ausentes não foram incluídos'} no backup.`,
          'error',
          7000,
        );
      }
      await loadStorage();
    } catch (error) {
      notify(describeError(error, 'Não foi possível gerar o backup. Tente novamente.'), 'error', 7000);
    } finally {
      setBusy(null);
      setExportProgress(null);
    }
  };

  const handleRestoreFileSelected = async (file: File | undefined) => {
    if (!file || isBusy) return;
    setBusy('inspect');
    setExportProgress({ fraction: 0.4, stage: 'Analisando backup…' });
    try {
      const info = await inspectBackupFile(file);
      setPendingRestore({ file, kind: info.kind, bookCount: info.bookCount });
    } catch (error) {
      notify(describeError(error, 'Não foi possível ler este arquivo de backup.'), 'error', 7000);
    } finally {
      setBusy(null);
      setExportProgress(null);
      if (restoreInputRef.current) restoreInputRef.current.value = '';
    }
  };

  const handleConfirmRestore = async (mode: RestoreMode) => {
    if (!pendingRestore || isBusy) return;
    const pending = pendingRestore;
    setBusy('restore');
    setExportProgress({ fraction: 0, stage: 'Restaurando backup…' });
    try {
      const summary: RestoreSummary = await restoreBackup(pending.file, mode, (fraction, stage) =>
        setExportProgress({ fraction, stage }),
      );
      await onLibraryChanged(true);
      await loadStorage();
      setPendingRestore(null);
      const parts: string[] = [];
      if (summary.restored > 0) {
        parts.push(
          summary.kind === 'progress'
            ? `${summary.restored} ${summary.restored === 1 ? 'progresso atualizado' : 'progressos atualizados'}`
            : `${summary.restored} ${summary.restored === 1 ? 'livro restaurado' : 'livros restaurados'}`,
        );
      }
      if (summary.skipped > 0) parts.push(`${summary.skipped} ${summary.skipped === 1 ? 'ignorado' : 'ignorados'}`);
      if (parts.length > 0) {
        notify(
          `Restauração concluída: ${parts.join(' · ')}.`,
          summary.restored > 0 ? 'success' : 'info',
          7000,
        );
      } else {
        notify('Nenhum item do backup pôde ser restaurado.', 'error', 7000);
      }
      if (summary.errors.length > 0) {
        notify(summary.errors[0], 'error', 9000);
      }
    } catch (error) {
      setPendingRestore(null);
      notify(describeError(error, 'Não foi possível restaurar o backup. O arquivo pode estar corrompido.'), 'error', 8000);
    } finally {
      setBusy(null);
      setExportProgress(null);
    }
  };

  const handleClearAll = async () => {
    if (isBusy) return;
    setBusy('clear');
    try {
      await clearLibrary();
      await onLibraryChanged(true);
      await loadStorage();
      setConfirmClear(false);
      notify('Todos os livros, capas e progressos foram apagados deste dispositivo.', 'success', 6000);
    } catch (error) {
      notify(describeError(error, 'Não foi possível apagar os dados do aplicativo.'), 'error', 7000);
    } finally {
      setBusy(null);
    }
  };

  const usageRatio = storage?.usageRatio ?? null;
  const storageWarning = usageRatio !== null && usageRatio >= 0.8;

  return (
    <>
      <Sheet
        open={open}
        onClose={() => {
          if (!isBusy && !pendingRestore && !confirmClear) onClose();
        }}
        labelledBy="data-title"
        className="data-sheet"
        closeOnBackdrop={!isBusy && !pendingRestore && !confirmClear}
      >
        <div className="sheet-header">
          <div>
            <span className="eyebrow">Dados e configurações</span>
            <h2 id="data-title">Sua estante, do seu jeito</h2>
          </div>
          <button
            type="button"
            className="icon-btn subtle"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Fechar dados e configurações"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="data-body">
          <div className={`connection-badge ${online ? 'is-online' : 'is-offline'}`}>
            {online ? <Wifi size={15} aria-hidden="true" /> : <CloudOff size={15} aria-hidden="true" />}
            <span>
              {online
                ? 'Você está online. O Estante continua funcionando normalmente sem conexão.'
                : 'Você está offline. Leitura, biblioteca e progresso continuam funcionando.'}
            </span>
          </div>

          <Section
            id="aparencia"
            icon={<Sun size={19} />}
            title="Aparência do aplicativo"
            description="Escolha como a interface deve aparecer neste dispositivo."
          >
            <div className="segmented-control three" role="group" aria-label="Tema do aplicativo">
              {(
                [
                  { value: 'light', label: 'Claro', icon: <Sun size={16} aria-hidden="true" /> },
                  { value: 'dark', label: 'Escuro', icon: <Moon size={16} aria-hidden="true" /> },
                  { value: 'system', label: 'Sistema', icon: <Monitor size={16} aria-hidden="true" /> },
                ] as Array<{ value: ThemePreference; label: string; icon: ReactNode }>
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={themePreference === option.value ? 'is-active' : ''}
                  onClick={() => onThemeChange(option.value)}
                  aria-pressed={themePreference === option.value}
                >
                  {option.icon}
                  {option.label}
                </button>
              ))}
            </div>
          </Section>

          <Section
            id="armazenamento"
            icon={<HardDrive size={19} />}
            title="Armazenamento local"
            description="Seus livros ficam no armazenamento do navegador neste dispositivo."
          >
            {storage ? (
              <>
                {storage.supported && usageRatio !== null ? (
                  <div className="storage-card">
                    <div className="storage-head">
                      <span>
                        <strong>{formatBytes(storage.usage)}</strong> usados de {formatBytes(storage.quota)}
                      </span>
                      <span className={storageWarning ? 'storage-percent is-warning' : 'storage-percent'}>
                        {formatPercent(usageRatio)}
                      </span>
                    </div>
                    <div
                      className={`progress-track progress-track-lg ${storageWarning ? 'is-warning' : ''}`}
                      role="progressbar"
                      aria-label="Uso do armazenamento disponível"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(usageRatio * 100)}
                    >
                      <span style={{ width: `${Math.max(2, Math.round(usageRatio * 100))}%` }} />
                    </div>
                    {usageRatio >= 0.85 ? (
                      <div className="inline-warning" role="alert">
                        <AlertTriangle size={17} aria-hidden="true" />
                        <span>
                          O armazenamento está quase cheio. Exporte um backup e exclua livros que não pretende ler
                          para evitar falhas de importação.
                        </span>
                      </div>
                    ) : usageRatio >= 0.7 ? (
                      <div className="inline-note">
                        <Info size={17} aria-hidden="true" />
                        <span>O espaço disponível está começando a ficar limitado. Considere exportar um backup.</span>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <p className="muted-text">
                    Este navegador não informou a cota de armazenamento disponível. Ainda é possível importar
                    livros, mas mantenha backups regulares.
                  </p>
                )}

                <div className="storage-persistence">
                  <div className="storage-persistence-copy">
                    {storage.persisted ? (
                      <>
                        <CheckCircle2 size={18} aria-hidden="true" className="icon-ok" />
                        <span>
                          <strong>Armazenamento persistente ativo.</strong> O navegador foi solicitado a não remover
                          seus dados automaticamente, embora isso não seja uma garantia absoluta.
                        </span>
                      </>
                    ) : (
                      <>
                        <Clock3 size={18} aria-hidden="true" />
                        <span>
                          <strong>Armazenamento persistente não ativado.</strong> Em situações de pouco espaço, o
                          iOS pode remover dados de aplicativos não utilizados. Faça backups com frequência.
                        </span>
                      </>
                    )}
                  </div>
                  {!storage.persisted && storage.persistenceSupported ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-small"
                      onClick={handlePersistRequest}
                      disabled={isBusy}
                    >
                      Solicitar armazenamento persistente
                    </button>
                  ) : null}
                </div>
              </>
            ) : (
              <p className="muted-text">Verificando espaço disponível…</p>
            )}
            <div className="inline-note">
              <Info size={17} aria-hidden="true" />
              <span>
                Limitações do iOS: o Safari pode aplicar limites de cota e remover dados de sites pouco usados.
                Não há garantia de retenção ilimitada. Exporte backups regularmente.
              </span>
            </div>
          </Section>

          <Section
            id="backup"
            icon={<DatabaseBackup size={19} />}
            title="Backup e restauração"
            description="Leve sua biblioteca e seu progresso para outro dispositivo compatível."
            sectionRef={backupSectionRef}
          >
            <div className="backup-cards">
              <div className="backup-card">
                <div className="backup-card-copy">
                  <strong>Backup completo</strong>
                  <p>
                    Inclui arquivos dos livros, capas, metadados, progresso e preferências em um único arquivo
                    <code>.zip</code>.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => handleExport('full')}
                  disabled={isBusy || bookCount === 0}
                  data-testid="export-full"
                >
                  <DatabaseBackup size={17} aria-hidden="true" />
                  {busy === 'full' ? 'Gerando backup…' : 'Exportar backup completo'}
                </button>
              </div>
              <div className="backup-card">
                <div className="backup-card-copy">
                  <strong>Progresso e metadados</strong>
                  <p>
                    Arquivo leve <code>.json</code> com páginas, posições e preferências. Ideal para sincronizar
                    o andamento da leitura entre dispositivos que já possuem os mesmos livros.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => handleExport('progress')}
                  disabled={isBusy || bookCount === 0}
                  data-testid="export-progress"
                >
                  <Download size={17} aria-hidden="true" />
                  {busy === 'progress' ? 'Gerando arquivo…' : 'Exportar progresso (.json)'}
                </button>
              </div>
            </div>

            <div className="backup-restore-box">
              <div>
                <strong>Restaurar um backup</strong>
                <p>
                  Selecione um arquivo <code>.zip</code> completo ou <code>.json</code> de progresso. Nada é
                  enviado para a internet.
                </p>
              </div>
              <input
                ref={restoreInputRef}
                type="file"
                accept=".zip,.json,application/zip,application/json"
                className="sr-only"
                onChange={(event) => void handleRestoreFileSelected(event.target.files?.[0])}
                data-testid="restore-input"
                tabIndex={-1}
              />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => restoreInputRef.current?.click()}
                disabled={isBusy}
                data-testid="restore-button"
              >
                <Upload size={17} aria-hidden="true" />
                {busy === 'inspect' ? 'Analisando…' : 'Selecionar backup'}
              </button>
            </div>

            {exportProgress ? (
              <div className="export-progress" aria-live="polite">
                <div className="import-current-head">
                  <span>{exportProgress.stage}</span>
                  <span>{Math.round(exportProgress.fraction * 100)}%</span>
                </div>
                <div className="progress-track">
                  <span style={{ width: `${Math.round(exportProgress.fraction * 100)}%` }} />
                </div>
              </div>
            ) : null}

            <div className="inline-note">
              <Info size={17} aria-hidden="true" />
              <span>
                No iPhone, o arquivo exportado é salvo em <b>Arquivos › Downloads</b> (ou no local escolhido pelo
                Safari). Guarde o backup fora do aparelho. Ao restaurar com “Substituir”, a biblioteca atual é
                apagada antes da restauração.
              </span>
            </div>
          </Section>

          <Section
            id="instalar"
            icon={<Smartphone size={19} />}
            title="Instalar no iPhone"
            description={
              standalone
                ? 'O Estante está aberto como aplicativo instalado.'
                : ios
                  ? 'Adicione o Estante à Tela de Início pelo Safari.'
                  : 'O Estante pode ser instalado em iPhone, Android e computadores compatíveis.'
            }
          >
            <ol className="install-steps">
              <li>
                <span className="step-number">1</span>
                <span>Abra o endereço do Estante no <b>Safari</b> do iPhone.</span>
              </li>
              <li>
                <span className="step-number">2</span>
                <span>
                  Toque no botão <b>Compartilhar</b> <Share size={14} aria-hidden="true" className="inline-icon" />.
                </span>
              </li>
              <li>
                <span className="step-number">3</span>
                <span>
                  Escolha <b>Adicionar à Tela de Início</b> e confirme em <b>Adicionar</b>.
                </span>
              </li>
              <li>
                <span className="step-number">4</span>
                <span>Abra o Estante pelo novo ícone. Ele inicia em tela cheia e funciona offline.</span>
              </li>
            </ol>
            <div className="inline-note">
              <Info size={17} aria-hidden="true" />
              <span>
                Use o ícone da Tela de Início para uma experiência de aplicativo. Cada navegador ou instalação
                mantém seu próprio armazenamento local; para levar livros de um para outro, use o backup.
              </span>
            </div>
          </Section>

          <Section
            id="privacidade"
            icon={<ShieldCheck size={19} />}
            title="Privacidade e segurança"
          >
            <ul className="privacy-list">
              <li>Os arquivos, capas e progresso ficam somente neste dispositivo, no IndexedDB.</li>
              <li>O Estante não envia livros para servidores, não exige conta e não inclui telemetria.</li>
              <li>
                EPUBs têm scripts, formulários e recursos ativos removidos antes de serem armazenados; a leitura
                acontece em um iframe isolado.
              </li>
              <li>PDFs são renderizados pelo PDF.js com execução de JavaScript desativada.</li>
            </ul>
          </Section>

          <Section
            id="zona-perigo"
            icon={<AlertTriangle size={19} />}
            title="Zona de risco"
            description="Estas ações não podem ser desfeitas sem um backup."
          >
            <button
              type="button"
              className="btn btn-danger-ghost btn-block"
              onClick={() => setConfirmClear(true)}
              disabled={isBusy || bookCount === 0}
              data-testid="clear-all"
            >
              <Trash2 size={17} aria-hidden="true" />
              Apagar todos os dados do aplicativo
            </button>
          </Section>

          <footer className="data-footer">
            <span>Estante 1.0.0</span>
            <span>Feito para ler com calma.</span>
          </footer>
        </div>
      </Sheet>

      {pendingRestore ? (
        <RestoreDialog
          pending={pendingRestore}
          existingBookCount={bookCount}
          busy={busy === 'restore'}
          onCancel={() => {
            if (busy !== 'restore') setPendingRestore(null);
          }}
          onRestore={(mode) => void handleConfirmRestore(mode)}
        />
      ) : null}

      <ConfirmDialog
        open={confirmClear}
        title="Apagar todos os dados?"
        message={`Todos os ${bookCount} ${bookCount === 1 ? 'livro armazenado' : 'livros armazenados'}, incluindo capas, progresso e preferências, serão apagados deste dispositivo. O aplicativo continuará instalado. Esta ação não pode ser desfeita.`}
        confirmLabel="Apagar tudo"
        cancelLabel="Manter meus livros"
        danger
        busy={busy === 'clear'}
        onCancel={() => {
          if (busy !== 'clear') setConfirmClear(false);
        }}
        onConfirm={() => void handleClearAll()}
      />
    </>
  );
}
