import { useEffect, useState, type FormEvent } from 'react';

import { isLanguage, languages, setLanguage, useLanguage, useTranslation, type Message } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { UpdateSettings } from '@/features/updates/app-updates';
import type { AppSettings, ShortcutRegistrationStatus } from '@/lib/types';

const STATUS_COPY: Record<ShortcutRegistrationStatus, Message> = {
  registered: '已注册',
  conflict: '快捷键冲突',
  denied: '系统拒绝注册',
  unregistered: '未注册',
};

type SettingsDialogProps = {
  open: boolean;
  settings?: AppSettings | null;
  submitting?: boolean;
  errorMessage?: string | null;
  onOpenChange: (open: boolean) => void;
  onSubmit: (quickSwitchShortcut: string) => Promise<void> | void;
};

function shortcutError(error: string, t: ReturnType<typeof useTranslation>) {
  if (error.includes('至少需要')) return t('快捷键至少需要 Control、Alt 或 Meta 之一');
  if (error.includes('只能包含')) return t('快捷键只能包含一个主键');
  if (error.includes('缺少主键') || error.includes('格式无效')) return t('快捷键缺少主键，请使用例如 Control+KeyO');
  if (error.includes('冲突')) return t('快捷键冲突');
  if (error.includes('拒绝')) return t('系统拒绝注册');
  return t('无法注册快捷键。');
}

function statusLabel(status?: string | null) {
  if (status && status in STATUS_COPY) {
    return STATUS_COPY[status as ShortcutRegistrationStatus];
  }
  return STATUS_COPY.unregistered;
}

export function SettingsDialog({
  open,
  settings,
  submitting = false,
  errorMessage,
  onOpenChange,
  onSubmit,
}: SettingsDialogProps) {
  const t = useTranslation();
  const language = useLanguage();
  const [languageError, setLanguageError] = useState(false);
  const [shortcut, setShortcut] = useState(settings?.quickSwitchShortcut ?? 'Control+KeyO');

  useEffect(() => {
    if (open) {
      setLanguageError(false);
      setShortcut(settings?.quickSwitchShortcut ?? 'Control+KeyO');
    }
  }, [open, settings?.quickSwitchShortcut]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitting) {
      return;
    }
    await onSubmit(shortcut.trim());
  }

  const rawError = errorMessage?.trim() || settings?.lastError?.trim() || null;

  const lastError = language === 'zh-CN' || !rawError || !/\p{Script=Han}/u.test(rawError)
    ? rawError
    : shortcutError(rawError, t);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="settings-dialog" className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <form className="grid gap-4" onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>{t('全局设置')}</DialogTitle>
            <DialogDescription>{t('配置快速切换快捷键。默认候选是 Ctrl+O，可以改成其他组合。')}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="settings-language">{t('界面语言')}</Label>
            <select
              id="settings-language"
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={language}
              aria-describedby="language-hint"
              onChange={event => {
                const next = event.target.value;
                if (!isLanguage(next)) return;
                try {
                  setLanguage(next);
                  setLanguageError(false);
                } catch {
                  setLanguageError(true);
                }
              }}
            >
              {Object.entries(languages).map(([code, name]) => (
                <option key={code} lang={code} value={code}>{name}</option>
              ))}
            </select>
            <p id="language-hint" className="text-xs text-muted-foreground">
              {languageError ? t('无法保存语言偏好。') : t('语言更改立即生效。')}
            </p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="settings-shortcut-input">{t('快速切换快捷键')}</Label>
            <Input
              id="settings-shortcut-input"
              data-testid="settings-shortcut-input"
              value={shortcut}
              placeholder="Control+KeyO"
              onChange={(event) => setShortcut(event.target.value)}
            />
          </div>
          <p className="text-sm text-muted-foreground" data-testid="settings-registration-status">
            {t('注册状态：')}{t(statusLabel(settings?.registrationStatus))}
          </p>
          <p className="text-sm text-muted-foreground" data-testid="settings-macos-accessibility-hint">
            {t('在 macOS 上，把窗口切到前面需要辅助功能权限。到系统设置 → 隐私与安全性 → 辅助功能里勾选本应用。没勾选时不会假装切换成功。')}
          </p>
          {lastError ? (
            <p className="text-sm text-destructive" data-testid="settings-last-error">
              {lastError}
            </p>
          ) : null}
          <UpdateSettings pendingChanges={submitting || shortcut !== (settings?.quickSwitchShortcut ?? 'Control+KeyO')} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('取消')}
            </Button>
            <Button type="submit" data-testid="settings-save-button" disabled={submitting}>
              {submitting ? t('保存中…') : t('保存')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
