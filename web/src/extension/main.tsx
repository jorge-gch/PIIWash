import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../index.css';
import { PopupApp } from './PopupApp';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found in popup.html');
}

createRoot(rootEl).render(
  <StrictMode>
    <PopupApp />
  </StrictMode>,
);
