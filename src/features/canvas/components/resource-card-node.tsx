import { createContext, useContext } from 'react';
import type { NodeProps } from '@xyflow/react';
import { ArrowUpRight, LoaderCircle, RotateCw, X } from 'lucide-react';

import { useTranslation } from '@/lib/i18n';
import { canReopenWorkspaceApp, displayWorkspaceAppTitle, workspaceAppStatusLabel } from '@/features/windows/window-status';
import type { WorkspaceApp } from '@/lib/types';
import type { CanvasFlowNode } from '../persist';

export type ResourceActions = {
  pendingAppIds?: string[];
  onActivateApp?: (app: WorkspaceApp) => void;
  onReopenApp?: (app: WorkspaceApp) => void;
  onRemoveApp?: (app: WorkspaceApp) => void;
  onAddApp?: () => void;
};

export const ResourceContext = createContext<ResourceActions & { apps: Map<string, WorkspaceApp> }>({ apps: new Map() });

export function ResourceCardNode({ data, selected }: NodeProps<CanvasFlowNode>) {
  const t = useTranslation();
  const { apps, pendingAppIds, onActivateApp, onReopenApp, onRemoveApp } = useContext(ResourceContext);
  const app = apps.get(data.workspaceAppId ?? '');
  if (!app) return null;

  const pending = pendingAppIds?.includes(app.id) || app.status === 'launching';
  const reopen = canReopenWorkspaceApp(app.status);
  const activate = reopen ? onReopenApp ?? onActivateApp : onActivateApp;
  const Icon = pending ? LoaderCircle : reopen ? RotateCw : ArrowUpRight;
  const title = app.alias || app.windowTitle || displayWorkspaceAppTitle(app);
  const status = workspaceAppStatusLabel(app.status);
  const detail = app.status === 'running' ? (app.windowTitle ? t('窗口') : t('应用')) : status;
  const action = reopen ? t('重新打开') : t('切换窗口');

  return (
    <article
      className="studio-resource"
      data-testid="canvas-resource-card"
      data-workspace-app-card-id={app.id}
      data-app-status={app.status}
      data-selected={selected}
    >
      <button
        type="button"
        className="studio-launch"
        disabled={pending || !activate}
        title={app.errorMessage || `${action} · ${title}`}
        aria-label={`${action} ${title}（${app.name}，${status}）`}
        onClick={() => activate?.(app)}
      >
        {app.iconUrl ? (
          <img className="size-11 shrink-0 object-contain" src={app.iconUrl} alt="" draggable={false} />
        ) : (
          <span className="studio-initial">{Array.from(app.name)[0]}</span>
        )}
        <span className="grid min-w-0 flex-1 gap-1">
          <strong className="truncate font-semibold">{title}</strong>
          <span className="truncate text-[13px] text-muted-foreground">
            {title !== app.name && `${app.name} · `}{detail}{reopen && ' ' + t('· 重新打开')}
          </span>
        </span>
        <Icon size={17} className={pending ? 'animate-spin' : 'text-muted-foreground'} />
      </button>
      {onRemoveApp && (
        <button
          type="button"
          className="nodrag studio-remove"
          aria-label={t('移出工作区 {value}', title)}
          title={t('移出工作区，保留真实窗口')}
          disabled={pending}
          onClick={() => onRemoveApp(app)}
        >
          <X size={14} />
        </button>
      )}
    </article>
  );
}
