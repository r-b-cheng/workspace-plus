import { translate } from '@/lib/i18n';
import { AppApiError, callCommand } from '@/features/api/tauri-client';
import { isMacOS } from '@/lib/platform';
import type {
  AddManualAppInput,
  EmbedWorkspaceAppResult,
  EmbedWorkspaceAppWindowInput,
  InstalledApp,
  LaunchWorkspaceAppInput,
  ListInstalledAppsInput,
  ReleaseEmbeddedWindowInput,
  ReleaseEmbeddedWindowResult,
  RemoveWorkspaceAppResult,
  SearchInstalledAppsInput,
  SetWorkspaceAppEmbedInput,
  WorkspaceApp,
  WorkspaceAppIdInput,
  WorkspaceIdInput,
} from '@/lib/types';

export type AppScanFolder = {
  path: string;
  status: 'complete' | 'partial' | 'unavailable';
};

export type ScanFolderChange = { add: string[] } | { remove: string };

export async function pickManualAppPath(): Promise<string | null> {
  try {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const selected = await open({
      multiple: false,
      filters: isMacOS()
        ? [{ name: translate('应用程序'), extensions: ['app'] }]
        : [{ name: translate('可执行文件或快捷方式'), extensions: ['exe', 'lnk'] }],
    });

    if (typeof selected === 'string' && selected.trim()) {
      return selected;
    }
    return null;
  } catch (error) {
    if (error instanceof AppApiError) {
      throw error;
    }
    throw new AppApiError('Internal', translate('无法打开文件选择对话框'), error);
  }
}

export const appApi = {
  listWorkspaceApps(input: WorkspaceIdInput): Promise<WorkspaceApp[]> {
    return callCommand<WorkspaceApp[]>('list_workspace_apps', {
      workspaceId: input.workspaceId,
    });
  },

  listInstalledApps(input: ListInstalledAppsInput = {}): Promise<InstalledApp[]> {
    return callCommand<InstalledApp[]>('list_installed_apps', {
      workspaceId: input.workspaceId,
    });
  },

  searchInstalledApps(input: SearchInstalledAppsInput): Promise<InstalledApp[]> {
    return callCommand<InstalledApp[]>('search_installed_apps', {
      query: input.query,
      workspaceId: input.workspaceId,
    });
  },

  refreshInstalledApps(): Promise<InstalledApp[]> {
    return callCommand<InstalledApp[]>('refresh_installed_apps');
  },

  async pickAppScanFolders(): Promise<string[]> {
    const { open } = await import('@tauri-apps/plugin-dialog');
    return (await open({ directory: true, multiple: true })) ?? [];
  },

  listAppScanFolders(): Promise<AppScanFolder[]> {
    return callCommand<AppScanFolder[]>('list_app_scan_folders');
  },

  updateAppScanFolders(change: ScanFolderChange): Promise<AppScanFolder[]> {
    return callCommand<AppScanFolder[]>('update_app_scan_folders', { change });
  },

  addManualApp(input: AddManualAppInput): Promise<InstalledApp> {
    return callCommand<InstalledApp>('add_manual_app', {
      path: input.path,
      workspaceId: input.workspaceId,
    });
  },

  launchWorkspaceApp(input: LaunchWorkspaceAppInput): Promise<WorkspaceApp> {
    return callCommand<WorkspaceApp>('launch_workspace_app', {
      workspaceId: input.workspaceId,
      installedAppId: input.installedAppId,
    });
  },

  focusWorkspaceApp(input: WorkspaceAppIdInput): Promise<WorkspaceApp> {
    return callCommand<WorkspaceApp>('focus_workspace_app', {
      workspaceAppId: input.workspaceAppId,
    });
  },

  removeWorkspaceApp(input: WorkspaceAppIdInput): Promise<RemoveWorkspaceAppResult> {
    return callCommand<RemoveWorkspaceAppResult>('remove_workspace_app', {
      workspaceAppId: input.workspaceAppId,
    });
  },

  setWorkspaceAppEmbed(input: SetWorkspaceAppEmbedInput): Promise<WorkspaceApp> {
    return callCommand<WorkspaceApp>('set_workspace_app_embed', {
      workspaceAppId: input.workspaceAppId,
      embedEnabled: input.embedEnabled,
    });
  },

  embedWorkspaceAppWindow(input: EmbedWorkspaceAppWindowInput): Promise<EmbedWorkspaceAppResult> {
    return callCommand<EmbedWorkspaceAppResult>('embed_workspace_app_window', {
      workspaceAppId: input.workspaceAppId,
      hostBounds: input.hostBounds,
      previewSeq: input.previewSeq,
    });
  },

  releaseEmbeddedWindow(
    input: ReleaseEmbeddedWindowInput = {},
  ): Promise<ReleaseEmbeddedWindowResult> {
    return callCommand<ReleaseEmbeddedWindowResult>('release_embedded_window', {
      workspaceAppId: input.workspaceAppId,
      throughPreviewSeq: input.throughPreviewSeq,
    });
  },

  pickManualAppPath,
};
