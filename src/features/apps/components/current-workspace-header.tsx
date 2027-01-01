import { Moon, Plus, Search, Sun } from 'lucide-react';
import { useLayoutEffect, useState, type ReactNode } from 'react';

import { useTranslation, translate } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { useQuickSwitchStore } from '@/features/quick-switch';
import { formatDisplayTime } from '@/lib/datetime';
import type { CanvasSaveStatus } from '@/lib/types';

type CurrentWorkspaceHeaderProps = {
  children?: ReactNode;
  onAddApp?: () => void;
  appsLoading?: boolean;
  saveStatus?: CanvasSaveStatus;
  lastSavedAt?: string | null;
  onRetrySave?: () => void;
};

const themeKey = 'workspace-plus.theme';
const darkScheme = '(prefers-color-scheme: dark)';

function ThemeButton() {
  const t = useTranslation();
  const [theme, setTheme] = useState(() => window.localStorage.getItem(themeKey));
  const [systemDark, setSystemDark] = useState(() => Boolean(window.matchMedia?.(darkScheme).matches));
  const dark = theme ? theme === 'dark' : systemDark;

  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.documentElement.classList.toggle('light', theme === 'light');
    if (theme) return;

    const media = window.matchMedia?.(darkScheme);
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    media?.addEventListener('change', onChange);
    return () => media?.removeEventListener('change', onChange);
  }, [theme]);

  const label = dark ? t('切换为浅色模式') : t('切换为深色模式');
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="rounded-full"
      title={label}
      aria-label={label}
      onClick={() => {
        const next = dark ? 'light' : 'dark';
        setTheme(next);
        window.localStorage.setItem(themeKey, next);
      }}
    >
      {dark ? <Sun className="size-[19px]" /> : <Moon className="size-[19px]" />}
    </Button>
  );
}

function saveStatusLabel(status: CanvasSaveStatus, lastSavedAt?: string | null) {
  switch (status) {
    case 'saving':
      return translate('保存中…');
    case 'saved':
      return lastSavedAt ? translate('已保存 · {value}', formatDisplayTime(lastSavedAt)) : translate('已保存');
    case 'save-failed':
      return translate('保存失败');
    default:
      return translate('白板就绪');
  }
}

export function CurrentWorkspaceHeader({
  children,
  onAddApp,
  appsLoading,
  saveStatus = 'idle',
  lastSavedAt,
  onRetrySave,
}: CurrentWorkspaceHeaderProps) {
  const t = useTranslation();
  const openQuickSwitch = useQuickSwitchStore((state) => state.openPanel);

  return (
    <header className="relative z-20 flex min-w-0 shrink-0 items-center gap-3 pt-4 pr-[18px] pb-2 pl-[22px] max-[1050px]:pl-2.5">
      {children}
      {saveStatus !== 'idle' && (
        <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          <span role="status" data-testid="save-status" data-save-state={saveStatus}>
            {saveStatusLabel(saveStatus, lastSavedAt)}
          </span>
          {saveStatus === 'save-failed' && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 rounded-full px-2 text-xs text-destructive"
              data-testid="retry-save-button"
              onClick={onRetrySave}
            >
              {t('重试')}
            </Button>
          )}
        </div>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-3">
        {appsLoading && <span role="status" className="text-xs text-muted-foreground">{t('正在加载资源…')}</span>}
        <div className="glass flex h-10 items-center gap-px rounded-full bg-card/80 px-[5px] shadow-md">
          <ThemeButton />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="rounded-full"
            aria-label={t('搜索与快速切换')}
            title={t('搜索与快速切换')}
            data-testid="quick-switch-open-button"
            onClick={openQuickSwitch}
          >
            <Search className="size-[19px]" />
          </Button>
        </div>
        {onAddApp && (
          <Button
            type="button"
            className="h-10 rounded-full bg-[#0064d9] text-white shadow-[inset_0_2px_2px_#ffffff55,0_3px_9px_#0068f425] hover:bg-[#005cc7] has-[>svg]:px-[17px]"
            data-testid="add-app-button"
            onClick={onAddApp}
          >
            <Plus className="size-[18px]" /> {t('关联资源')}
          </Button>
        )}
      </div>
    </header>
  );
}
