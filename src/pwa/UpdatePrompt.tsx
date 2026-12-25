import { useEffect } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { CheckCircle2, RefreshCw, X } from 'lucide-react';

/**
 * Avisa quando o aplicativo ficou disponível offline e quando uma nova versão
 * foi baixada, permitindo que a pessoa escolha o momento de atualizar.
 */
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisterError(error) {
      // Apenas registra a falha técnica; nenhum dado de leitura é enviado.
      console.warn('Não foi possível registrar o modo offline.', error);
    },
  });

  useEffect(() => {
    if (!offlineReady) return;
    const timer = window.setTimeout(() => setOfflineReady(false), 6000);
    return () => window.clearTimeout(timer);
  }, [offlineReady, setOfflineReady]);

  if (!needRefresh && !offlineReady) return null;

  return (
    <div className="pwa-toast-layer" role="status" aria-live="polite">
      {needRefresh ? (
        <div className="pwa-toast" data-testid="pwa-update">
          <span className="pwa-toast-icon" aria-hidden="true">
            <RefreshCw size={17} />
          </span>
          <span className="pwa-toast-text">
            <strong>Nova versão disponível</strong>
            <span>Atualize para carregar as melhorias mais recentes.</span>
          </span>
          <div className="pwa-toast-actions">
            <button
              type="button"
              className="btn btn-primary btn-small"
              onClick={() => void updateServiceWorker(true)}
              data-testid="pwa-update-button"
            >
              Atualizar
            </button>
            <button
              type="button"
              className="icon-btn subtle"
              onClick={() => setNeedRefresh(false)}
              aria-label="Adiar atualização"
            >
              <X size={17} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : (
        <div className="pwa-toast" data-testid="pwa-offline-ready">
          <span className="pwa-toast-icon is-ok" aria-hidden="true">
            <CheckCircle2 size={17} />
          </span>
          <span className="pwa-toast-text">
            <strong>Pronto para usar offline</strong>
            <span>O Estante agora abre sem conexão com a internet.</span>
          </span>
          <button
            type="button"
            className="icon-btn subtle"
            onClick={() => setOfflineReady(false)}
            aria-label="Fechar aviso"
          >
            <X size={17} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
