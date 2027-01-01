import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { useTranslation, type Message } from '@/lib/i18n';
import { isMacOS } from '@/lib/platform';
import {
  checkForUpdates, dismissUpdate, installUpdate, reviewUpdate, useUpdate, type UpdateState,
} from './update-store';

const CHECK_INTERVAL = 4 * 60 * 60 * 1000;
const restartRequired = '更新已安装。请保存工作后手动重启应用。';

function supportsUpdates() {
  return import.meta.env.PROD && isTauri() && isMacOS() && getCurrentWindow().label === 'main';
}

export function UpdateSettings({ pendingChanges }: { pendingChanges: boolean }) {
  const t = useTranslation();
  const state = useUpdate();
  if (!supportsUpdates()) return null;
  const available = state.phase === 'available';
  return (
    <div className="grid gap-2 border-t pt-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{t('软件更新')}</span>
        {state.phase !== 'restartRequired' && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={state.phase === 'checking' || (available && pendingChanges)}
            onClick={available ? reviewUpdate : checkForUpdates}
          >
            {available ? t('查看更新') : state.phase === 'checking' ? t('正在检查…') : t('检查更新')}
          </Button>
        )}
      </div>
      <div role="status" className="text-xs text-muted-foreground">
        {state.phase === 'current' && t('已是最新版本。')}
        {state.phase === 'checkFailed' && t('无法检查更新，请检查网络连接后重试。')}
        {state.phase === 'restartRequired' && t(restartRequired)}
        {available && t('发现新版本 {value}', state.update.version)}
        {available && pendingChanges && <p>{t('请先保存快捷键更改。')}</p>}
      </div>
    </div>
  );
}

const progressLabels: Partial<Record<UpdateState['phase'], Message>> = {
  saving: '保存中…',
  downloading: '正在下载更新…',
  verifying: '正在验证签名…',
  installing: '正在安装更新…',
  restarting: '正在重启…',
};

export function AppUpdates({ settingsOpen }: { settingsOpen: boolean }) {
  const t = useTranslation();
  const state = useUpdate();
  useEffect(() => {
    if (!supportsUpdates()) return;
    const startup = window.setTimeout(checkForUpdates, 5_000);
    const periodic = window.setInterval(() => {
      // A newer release can supersede a notification left open for hours.
      if (useUpdate.getState().phase === 'available') dismissUpdate();
      void checkForUpdates();
    }, CHECK_INTERVAL);
    return () => {
      window.clearTimeout(startup);
      window.clearInterval(periodic);
      dismissUpdate();
    };
  }, []);

  if (state.phase === 'available') {
    if (settingsOpen) return null;
    // Let the user finish typing or drawing before opening a modal.
    return (
      <div
        role="status"
        className="fixed right-5 bottom-5 z-40 flex max-w-[90vw] items-center gap-2 rounded-xl border bg-popover p-3 text-sm text-popover-foreground shadow-lg"
      >
        <span className="min-w-0 break-words">{t('发现新版本 {value}', state.update.version)}</span>
        <Button size="sm" variant="ghost" onClick={dismissUpdate}>{t('稍后')}</Button>
        <Button size="sm" onClick={reviewUpdate}>{t('查看更新')}</Button>
      </div>
    );
  }

  const confirming = state.phase === 'confirm';
  const progress = progressLabels[state.phase];
  const restartPending = state.phase === 'restartRequired' && !state.dismissed;
  if (!confirming && !progress && !restartPending && state.phase !== 'failed') return null;

  return (
    <Dialog open onOpenChange={open => { if (!open && !progress) dismissUpdate(); }}>
      <DialogContent
        className="nokey sm:max-w-md"
        showCloseButton={!progress}
      >
        <DialogHeader>
          <DialogTitle className="break-words pr-5">
            {confirming ? t('发现新版本 {value}', state.update.version) : t('软件更新')}
          </DialogTitle>
          <DialogDescription aria-live="polite">
            {confirming && t('当前版本为 {value}。将保存白板、下载并安装更新，然后重启应用。', state.update.currentVersion)}
            {state.phase === 'failed' && t(state.message)}
            {state.phase === 'restartRequired' && t(restartRequired)}
            {progress && t(progress)}
            {state.phase === 'downloading' && state.percent !== undefined && ` ${state.percent}%`}
          </DialogDescription>
        </DialogHeader>
        {progress ? (
          <progress
            className="h-2 w-full accent-primary"
            aria-label={t('软件更新')}
            max={100}
            value={state.phase === 'downloading' ? state.percent : undefined}
          />
        ) : (
          <DialogFooter className="flex-wrap">
            <Button variant="outline" onClick={dismissUpdate}>{confirming ? t('稍后') : t('关闭')}</Button>
            {confirming && <Button onClick={installUpdate}>{t('更新并重启')}</Button>}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
