import { useEffect } from 'react';

import { callCommand } from '@/features/api/tauri-client';

export function useMenuSearch(ready: boolean, selectWorkspace: (id: string) => Promise<void>) {
  useEffect(() => {
    if (!ready || !navigator.platform.startsWith('Mac')) {
      return;
    }

    let cancelled = false;
    let unlisten: (() => void) | undefined;

    async function enable() {
      const { isTauri } = await import('@tauri-apps/api/core');
      if (cancelled || !isTauri()) return;

      const { listen } = await import('@tauri-apps/api/event');
      const cleanup = await listen<string>(
        'menu-search:workspace',
        ({ payload }) => {
          if (cancelled) return;
          // Use the shell's normal selection path, including its pending whiteboard save.
          void selectWorkspace(payload).catch((error) => console.error('Workspace selection failed', error));
        },
        { target: 'main' },
      );
      if (cancelled) {
        cleanup();
        return;
      }
      unlisten = cleanup;
      await callCommand('enable_menu_search');
    }

    void enable().catch((error) => console.error('Menu bar search unavailable', error));
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [ready, selectWorkspace]);
}
