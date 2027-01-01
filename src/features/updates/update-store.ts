import { relaunch } from '@tauri-apps/plugin-process';
import { check, type DownloadEvent, type Update } from '@tauri-apps/plugin-updater';
import { create } from 'zustand';

import { beginExit, cancelExit, saveBeforeExit } from '@/app/exit';
import type { Message } from '@/lib/i18n';

export type UpdateState =
  | { phase: 'idle' | 'checking' | 'current' | 'checkFailed' }
  | { phase: 'available' | 'confirm'; update: Update }
  | { phase: 'downloading'; percent?: number }
  | { phase: 'saving' | 'verifying' | 'installing' | 'restarting' }
  | { phase: 'failed'; message: Message }
  | { phase: 'restartRequired'; dismissed: boolean };

export const useUpdate = create<UpdateState>(() => ({ phase: 'idle' }));

function transition(state: UpdateState) {
  useUpdate.setState(state, true);
}

function release(update: Update) {
  void update.close().catch(error => console.error('Could not release update', error));
}

// Manual checks, the startup timer and periodic checks share a single native resource.
export async function checkForUpdates() {
  const { phase } = useUpdate.getState();
  if (phase !== 'idle' && phase !== 'current' && phase !== 'checkFailed') return;
  const checking = { phase: 'checking' } as const;
  transition(checking);
  try {
    const update = await check({ timeout: 20_000 });
    if (useUpdate.getState() !== checking) {
      if (update) release(update);
      return;
    }
    transition(update ? { phase: 'available', update } : { phase: 'current' });
  } catch (error) {
    console.error('Update check failed', error);
    if (useUpdate.getState() === checking) transition({ phase: 'checkFailed' });
  }
}

export function reviewUpdate() {
  const state = useUpdate.getState();
  if (state.phase === 'available') transition({ phase: 'confirm', update: state.update });
}

export function dismissUpdate() {
  const state = useUpdate.getState();
  if (state.phase === 'restartRequired') {
    transition({ phase: 'restartRequired', dismissed: true });
  } else if (state.phase === 'checking' || state.phase === 'failed' || 'update' in state) {
    transition({ phase: 'idle' });
    if ('update' in state) release(state.update);
  }
}

function downloadProgress() {
  let total: number | undefined;
  let received = 0;
  return (event: DownloadEvent) => {
    const state = useUpdate.getState();
    if (state.phase !== 'downloading') return;
    if (event.event === 'Started') {
      total = event.data.contentLength;
    } else if (event.event === 'Progress') {
      received += event.data.chunkLength;
      if (!total) return;
      const percent = Math.min(100, Math.floor(received * 100 / total));
      if (state.percent !== percent) transition({ phase: 'downloading', percent });
    } else {
      // Finished marks the last byte. Only download() resolving proves signature validity.
      transition({ phase: 'verifying' });
    }
  };
}

const saveFailure = '白板尚未保存，更新已停止。请保存后重试。';

export async function installUpdate() {
  const state = useUpdate.getState();
  if (state.phase !== 'confirm' || !beginExit()) return;
  const { update } = state;
  let failure: Message = saveFailure;
  transition({ phase: 'saving' });
  try {
    if (!await saveBeforeExit()) throw new Error('Unsaved canvas');
    failure = '下载或签名验证失败。请稍后重试。';
    transition({ phase: 'downloading' });
    await update.download(downloadProgress(), { timeout: 300_000 });

    failure = saveFailure;
    transition({ phase: 'saving' });
    if (!await saveBeforeExit()) throw new Error('Unsaved canvas');
    failure = '安装失败。请确认应用已移至“应用程序”文件夹且可写，然后重试。';
    transition({ phase: 'installing' });
    await update.install();
  } catch (error) {
    console.error('Update stopped', error);
    cancelExit();
    transition({ phase: 'failed', message: failure });
    return;
  } finally {
    release(update);
  }

  // Installation succeeded. Never offer to reinstall if the relaunch request fails.
  transition({ phase: 'restarting' });
  try {
    if (!await saveBeforeExit()) throw new Error('Unsaved canvas');
    await relaunch();
  } catch (error) {
    console.error('Update installed but restart stopped', error);
    cancelExit();
    transition({ phase: 'restartRequired', dismissed: false });
  }
}
