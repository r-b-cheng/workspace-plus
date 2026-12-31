/// <reference types="vite/client" />

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { WorkspaceShell } from './app/workspace-shell';
import { flushCanvasBeforeClose } from './features/canvas/store/canvas-store';
import './styles/app.css';

if ('__TAURI_INTERNALS__' in window) {
  void import('@tauri-apps/api/window').then(({ getCurrentWindow }) => {
    let closing = false;
    return getCurrentWindow().onCloseRequested(async (event) => {
      if (closing) {
        event.preventDefault();
        return;
      }
      closing = true;
      // Commit the in-place drawing editor before reading the store.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      if (!await flushCanvasBeforeClose()) {
        event.preventDefault();
        closing = false;
        await getCurrentWindow().show();
        await getCurrentWindow().setFocus();
      }
    });
  });
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <WorkspaceShell />
  </StrictMode>,
);
