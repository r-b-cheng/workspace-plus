import type { Message } from '@/lib/i18n';

export type QuickSwitchAction = 'focus' | 'reopen' | 'addAndLaunch';

export type QuickSwitchResult = {
  id: string;
  title: string;
  subtitle?: string;
  action: QuickSwitchAction;
  actionLabel: Message;
  workspaceAppId?: string;
  installedAppId?: string;
};

export const QUICK_SWITCH_ACTION_LABELS: Record<QuickSwitchAction, Message> = {
  focus: '切换窗口',
  reopen: '重新打开',
  addAndLaunch: '添加并打开',
};

export const QUICK_SWITCH_OPEN_EVENT = 'quick-switch:open';
export const QUICK_SWITCH_INSTALLED_LIMIT = 20;
