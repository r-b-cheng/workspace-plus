import { emit } from '@tauri-apps/api/event';

import type { Message } from '@/lib/i18n';
import { appApi } from '@/features/api/app-api';
import { callCommand, toAppApiError } from '@/features/api/tauri-client';
import { workspaceApi } from '@/features/api/workspace-api';
import { buildQuickSwitchResults } from '@/features/quick-switch/build-results';
import { isWindowClosedError } from '@/lib/errors';
import type { Workspace, WorkspaceApp } from '@/lib/types';

export type SearchData = {
  workspaces: Workspace[];
  apps: WorkspaceApp[];
  partial: boolean;
};

export type SearchResult = {
  workspace: Workspace;
  title: string;
  actionLabel: Message;
  app?: { id: string; installedAppId: string; focus: boolean };
};

export async function loadSearchData(): Promise<SearchData> {
  const workspaces = await workspaceApi.listWorkspaces();
  const lists = await Promise.allSettled(
    workspaces.map(({ id }) => appApi.listWorkspaceApps({ workspaceId: id })),
  );
  return {
    workspaces,
    apps: lists.flatMap((list) => list.status === 'fulfilled' ? list.value : []),
    partial: lists.some((list) => list.status === 'rejected'),
  };
}

export function searchResults({ workspaces, apps }: SearchData, query: string): SearchResult[] {
  const term = query.trim().toLowerCase();
  const results: SearchResult[] = workspaces
    .filter(({ name }) => name.toLowerCase().includes(term))
    .map((workspace) => ({ workspace, title: workspace.name, actionLabel: '打开工作区' }));

  const byWorkspace = new Map(workspaces.map((workspace) => [workspace.id, workspace]));
  const byApp = new Map(apps.map((app) => [app.id, app]));
  const matches = buildQuickSwitchResults({ query, workspaceApps: apps, installedApps: [] });
  for (const match of matches) {
    const app = byApp.get(match.id);
    if (!app || app.status === 'launching') continue;
    const workspace = byWorkspace.get(app.workspaceId);
    if (workspace) {
      results.push({
        workspace,
        title: match.title,
        actionLabel: match.actionLabel,
        app: { id: app.id, installedAppId: app.installedAppId, focus: match.action === 'focus' },
      });
    }
  }
  return results;
}

export async function openResult(result?: SearchResult) {
  if (!result?.app) {
    await callCommand('show_main_workspace', { workspaceId: result?.workspace.id ?? null });
    return;
  }

  const { app, workspace } = result;
  try {
    if (app.focus) {
      try {
        await appApi.focusWorkspaceApp({ workspaceAppId: app.id });
        return;
      } catch (error) {
        // The window may have closed since the menu opened.
        if (!isWindowClosedError(toAppApiError(error))) throw error;
      }
    }
    await appApi.launchWorkspaceApp({ workspaceId: workspace.id, installedAppId: app.installedAppId });
  } finally {
    // The shell refreshes its own cards, including when a launch fails.
    void emit('workspace-windows-changed', { workspaceId: workspace.id, workspaceAppId: app.id })
      .catch((error) => console.error('App status refresh failed', error));
  }
}
