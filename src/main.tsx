import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';

const isSingleFile =
  typeof __SINGLE_FILE_BUILD__ !== 'undefined' && __SINGLE_FILE_BUILD__;

if (!isSingleFile && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  if (import.meta.env.PROD && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // ignore offline SW registration errors
      });
    });
  } else if (import.meta.env.DEV) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => regs.forEach((r) => r.unregister()))
      .catch(() => {});
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
