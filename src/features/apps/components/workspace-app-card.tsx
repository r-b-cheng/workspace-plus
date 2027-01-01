import { useTranslation } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { useWorkspaceAppStore } from '@/features/apps/store/workspace-app-store';
import {
  canFocusWorkspaceApp,
  canReopenWorkspaceApp,
  displayWorkspaceAppTitle,
  workspaceAppStatusLabel,
  workspaceAppWindowStatusLabel,
} from '@/features/windows/window-status';
import { cn } from '@/lib/cn';
import type { WorkspaceApp, WorkspaceAppWindow } from '@/lib/types';

export const REMOVE_WORKSPACE_APP_COPY = '移出工作区不会关闭真实窗口，也不会卸载软件。';
export const WINDOW_CLOSED_HINT = '当前任务没有可用窗口，可以重新打开。';

const EMPTY_WINDOWS: WorkspaceAppWindow[] = [];

type WorkspaceAppCardProps = {
  app: WorkspaceApp;
  compact?: boolean;
  pending?: boolean;
  onActivate: (app: WorkspaceApp) => void;
  onReopen: (app: WorkspaceApp) => void;
  onRemove: (app: WorkspaceApp) => void;
};

export function WorkspaceAppCard({
  app,
  compact = false,
  pending = false,
  onActivate,
  onReopen,
  onRemove,
}: WorkspaceAppCardProps) {
  const t = useTranslation();
  const showReopen = canReopenWorkspaceApp(app.status);
  const windows = useWorkspaceAppStore(
    (state) => state.windowsByWorkspaceAppId[app.id] ?? EMPTY_WINDOWS,
  );
  const windowsExpanded = useWorkspaceAppStore((state) =>
    state.expandedWorkspaceAppIds.includes(app.id),
  );
  const windowsLoading = useWorkspaceAppStore((state) =>
    state.windowsLoadingIds.includes(app.id),
  );
  const toggleWorkspaceAppWindows = useWorkspaceAppStore(
    (state) => state.toggleWorkspaceAppWindows,
  );
  const focusNativeWindow = useWorkspaceAppStore((state) => state.focusNativeWindow);
  const runningWindows = windows.filter((item) => item.status === 'running');

  const actionClassName = compact
    ? 'h-auto w-fit max-w-full min-w-0 shrink whitespace-normal rounded-lg px-2 py-1.5 text-sm'
    : 'h-auto w-fit max-w-full min-w-0 shrink whitespace-normal rounded-lg px-2.5 py-2';

  return (
    <article
      className={cn(
        'flex min-w-0 overflow-hidden rounded-[10px] border border-border bg-card',
        compact ? 'flex-col p-3' : 'min-h-[112px] flex-col justify-between p-4',
      )}
      data-testid="workspace-app-card"
      data-workspace-app-card-id={app.id}
      data-app-status={app.status}
      data-layout={compact ? 'stack' : 'card'}
    >
      <div
        className={cn(
          'flex min-w-0',
          compact ? 'flex-row items-start gap-2' : 'flex-col justify-between',
        )}
      >
        <button
          type="button"
          className={cn('grid min-w-0 gap-1 text-left', compact && 'flex-1')}
          data-testid="workspace-app-activate-button"
          onClick={() => onActivate(app)}
        >
          <strong className="min-w-0 truncate">{displayWorkspaceAppTitle(app)}</strong>
          <span className="min-w-0 truncate text-sm text-muted-foreground">
            {app.windowTitle ?? workspaceAppStatusLabel(app.status)}
          </span>
          {app.status === 'closed' ? (
            <span className="min-w-0 truncate text-sm text-destructive" data-testid="window-closed-hint">
              {t(WINDOW_CLOSED_HINT)}
            </span>
          ) : app.errorMessage ? (
            <span className="min-w-0 break-words text-sm text-destructive">{app.errorMessage}</span>
          ) : null}
        </button>
        <div
          className={cn(
            'flex min-w-0 flex-wrap items-center gap-2',
            compact ? 'max-w-[46%] shrink-0 justify-end' : 'mt-3',
          )}
        >
          {canFocusWorkspaceApp(app.status) ? (
            <Button
              variant="ghost"
              className={cn(actionClassName, 'bg-accent text-accent-foreground')}
              disabled={pending}
              onClick={() => onActivate(app)}
            >
              {t('切换窗口')}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            className={cn(actionClassName, 'text-muted-foreground')}
            data-testid="workspace-app-windows-toggle"
            disabled={pending}
            onClick={() => void toggleWorkspaceAppWindows(app.id)}
          >
            {t('窗口列表')}
          </Button>
          {showReopen ? (
            <Button
              variant="ghost"
              className={cn(actionClassName, 'bg-accent text-accent-foreground')}
              data-testid={`workspace-app-reopen-button-${app.id}`}
              disabled={pending || app.status === 'launching'}
              onClick={() => onReopen(app)}
            >
              {app.status === 'launching' ? t('启动中…') : t('重新打开')}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            className={cn(actionClassName, 'text-muted-foreground')}
            data-testid={`workspace-app-remove-button-${app.id}`}
            title={t(REMOVE_WORKSPACE_APP_COPY)}
            disabled={pending}
            onClick={() => onRemove(app)}
          >
            {t('移出工作区')}
          </Button>
        </div>
      </div>
      {windowsExpanded ? (
        <ul className="mt-3 grid min-w-0 gap-1" data-testid="workspace-app-windows">
          {windowsLoading && runningWindows.length === 0 ? (
            <li className="text-sm text-muted-foreground">{t('正在加载窗口…')}</li>
          ) : runningWindows.length === 0 ? (
            <li className="text-sm text-muted-foreground">{t('没有打开的窗口')}</li>
          ) : (
            runningWindows.map((item) => (
              <li key={item.id} className="min-w-0">
                <button
                  type="button"
                  className="flex w-full min-w-0 items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-accent"
                  data-testid="workspace-app-window-item"
                  data-window-status={item.status}
                  disabled={pending}
                  onClick={() => void focusNativeWindow(item.id, app.id)}
                >
                  <span className="min-w-0 truncate">{item.title || t('未命名窗口')}</span>
                  <span className="shrink-0 text-muted-foreground">{workspaceAppWindowStatusLabel(item.status)}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </article>
  );
}
