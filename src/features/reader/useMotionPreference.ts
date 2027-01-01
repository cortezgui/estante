import { useEffect } from 'react';

/**
 * Liga/desliga transições e animações da interface enquanto o leitor está aberto.
 * A preferência fica no documento para alcançar também os painéis renderizados em portal.
 */
export function useMotionPreference(animations: boolean): void {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('reduce-motion', !animations);
    return () => root.classList.remove('reduce-motion');
  }, [animations]);
}
