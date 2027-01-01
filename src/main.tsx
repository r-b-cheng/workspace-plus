/// <reference types="vite/client" />

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { WorkspaceShell } from './app/workspace-shell';
import { beginExit, cancelExit, saveBeforeExit } from './app/exit';
import './styles/app.css';

if ('__TAURI_INTERNALS__' in window) {
  void import('@tauri-apps/api/window').then(({ getCurrentWindow }) => {
    return getCurrentWindow().onCloseRequested(async (event) => {
      if (!beginExit()) {
        event.preventDefault();
        return;
      }
      if (!await saveBeforeExit()) {
        event.preventDefault();
        cancelExit();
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
