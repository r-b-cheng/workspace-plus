import { X } from 'lucide-react';
import { useState } from 'react';

import { useTranslation } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { filterWorkspaceApps, WorkspaceAppCardGrid } from '@/features/apps/components/workspace-app-card-grid';
import { WorkspaceAppTabs } from '@/features/apps/components/workspace-app-tabs';
import { useWorkspaceAppStore } from '@/features/apps/store/workspace-app-store';
import { isMacOS } from '@/lib/platform';
import type { WorkspaceApp } from '@/lib/types';

type WorkspaceResourcesProps = {
  onClose: () => void;
  onAddApp: () => void;
  onRemoveApp: (app: WorkspaceApp) => void;
};

export function WorkspaceResources({ onClose, onAddApp, onRemoveApp }: WorkspaceResourcesProps) {
  const t = useTranslation();
  const [query, setQuery] = useState('');
  const apps = useWorkspaceAppStore((state) => state.workspaceApps);
  const pendingIds = useWorkspaceAppStore((state) => state.pendingWorkspaceAppIds);
  const activate = useWorkspaceAppStore((state) => state.activateWorkspaceApp);
  const reopen = useWorkspaceAppStore((state) => state.reopenWorkspaceApp);
  const previewId = useWorkspaceAppStore((state) => state.embeddedWorkspaceAppId ?? state.pendingEmbedWorkspaceAppId);
  const preview = useWorkspaceAppStore((state) => state.embedWorkspaceAppWindow);
  const exitPreview = useWorkspaceAppStore((state) => state.releaseEmbeddedWindow);
  const visibleApps = filterWorkspaceApps(apps, query);

  return (
    <section
      aria-label={t('管理关联资源')}
      className="mx-4 mb-2 flex max-h-[38vh] shrink-0 flex-col gap-2 rounded-2xl border bg-card p-3 shadow-sm"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="flex items-center gap-3">
        <h2 className="shrink-0 text-sm font-semibold">{t('关联资源 ·')} {apps.length}</h2>
        <Input
          autoFocus
          type="search"
          aria-label={t('筛选关联资源')}
          data-testid="workspace-search-input"
          placeholder={t('搜索软件、备注或窗口标题')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Button type="button" size="icon" variant="ghost" aria-label={t('关闭资源管理')} onClick={onClose}>
          <X />
        </Button>
      </div>
      <div className="grid min-h-0 gap-2 overflow-y-auto overscroll-contain">
        {!isMacOS() && (
          <WorkspaceAppTabs
            apps={visibleApps}
            previewWorkspaceAppId={previewId}
            onActivate={activate}
            onPreview={(app) => void preview(app.id)}
            onExitPreview={() => void exitPreview()}
            onAddApp={onAddApp}
          />
        )}
        {!previewId && (
          <WorkspaceAppCardGrid
            apps={visibleApps}
            pendingAppIds={pendingIds}
            onActivate={activate}
            onReopen={reopen}
            onRemove={onRemoveApp}
          />
        )}
        {visibleApps.length === 0 && (
          <p className="p-2 text-sm text-muted-foreground">
            {query ? t('没有匹配的资源') : t('点击「关联资源」添加应用')}
          </p>
        )}
      </div>
    </section>
  );
}
