import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/manrope';
import '@fontsource-variable/lora';
import './styles.css';
import App from './App';
import { initializeTheme } from './hooks/useTheme';

initializeTheme();

const container = document.getElementById('root');
if (!container) {
  throw new Error('Elemento raiz do Estante não encontrado.');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
