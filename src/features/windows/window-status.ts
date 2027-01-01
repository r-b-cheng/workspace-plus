import { translate } from '@/lib/i18n';
import { ERROR_CODES } from '@/lib/errors';
import type { WorkspaceApp, WorkspaceAppStatus, WorkspaceAppWindowStatus } from '@/lib/types';

export function workspaceAppStatusLabel(status: WorkspaceAppStatus): string {
  switch (status) {
    case 'launching':
      return translate('启动中');
    case 'running':
      return translate('运行中');
    case 'closed':
      return translate('当前任务没有可用窗口');
    case 'launchFailed':
      return translate('启动失败');
    case 'focusFailed':
      return translate('聚焦失败');
    default:
      return translate('未启动');
  }
}

export function canFocusWorkspaceApp(status: WorkspaceAppStatus): boolean {
  return status === 'running' || status === 'focusFailed';
}

export function canReopenWorkspaceApp(status: WorkspaceAppStatus): boolean {
  return status === 'closed' || status === 'launchFailed' || status === 'notStarted';
}

export function statusFromErrorCode(code: string): WorkspaceAppStatus {
  switch (code) {
    case ERROR_CODES.WINDOW_CLOSED:
      return 'closed';
    case ERROR_CODES.FOCUS_DENIED:
      return 'focusFailed';
    default:
      return 'launchFailed';
  }
}

export function displayWorkspaceAppTitle(app: WorkspaceApp): string {
  if (app.alias) {
    return `${app.name} - ${app.alias}`;
  }
  return app.name;
}

export function canFocusWorkspaceAppWindow(status: WorkspaceAppWindowStatus): boolean {
  return status === 'running';
}

export function canPreviewWorkspaceApp(app: Pick<WorkspaceApp, 'status'>): boolean {
  return app.status === 'running';
}

export function workspaceAppWindowStatusLabel(status: WorkspaceAppWindowStatus): string {
  return status === 'closed' ? translate('已关闭') : translate('运行中');
}
