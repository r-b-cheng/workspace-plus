import { create } from 'zustand';

import { translate } from '@/lib/i18n';
import { appApi, type AppScanFolder, type ScanFolderChange } from '@/features/api/app-api';
import { windowApi } from '@/features/api/window-api';
import { AppApiError } from '@/features/api/tauri-client';
import { queryEmbedHostBounds, waitForEmbedHostBounds } from '@/features/windows/embed-host';
import { canFocusWorkspaceApp, statusFromErrorCode } from '@/features/windows/window-status';
import { ERROR_CODES, userMessageForError } from '@/lib/errors';
import { isMacOS } from '@/lib/platform';
import type {
  CommandError,
  EmbedWorkspaceAppResult,
  HostBounds,
  InstalledApp,
  WorkspaceApp,
  WorkspaceAppWindow,
} from '@/lib/types';

export type WorkspaceAppStoreData = {
  installedApps: InstalledApp[];
  appScanFolders: AppScanFolder[] | null;
  workspaceAppsByWorkspaceId: Record<string, WorkspaceApp[]>;
  currentWorkspaceId: string | null;
  workspaceApps: WorkspaceApp[];
  appDialogOpen: boolean;
  appSearchQuery: string;
  installedAppsLoading: boolean;
  workspaceAppsLoading: boolean;
  workspaceAppsReadyForWorkspaceId: string | null;
  refreshingInstalledApps: boolean;
  launchingInstalledAppIds: string[];
  pendingWorkspaceAppIds: string[];
  windowsByWorkspaceAppId: Record<string, WorkspaceAppWindow[]>;
  windowsLoadingIds: string[];
  expandedWorkspaceAppIds: string[];
  embeddedWorkspaceAppId: string | null;
  pendingEmbedWorkspaceAppId: string | null;
  appError: CommandError | null;
  alternateWindowError: CommandError | null;
};

export type WorkspaceAppStore = WorkspaceAppStoreData & {
  loadWorkspaceApps: (workspaceId: string) => Promise<void>;
  reloadWorkspaceAppsIfCurrent: (workspaceId: string) => Promise<void>;
  loadInstalledApps: (workspaceId?: string) => Promise<void>;
  searchInstalledApps: (query: string, workspaceId?: string) => Promise<void>;
  refreshInstalledApps: (workspaceId?: string, change?: ScanFolderChange) => Promise<void>;
  addAppScanFolders: (workspaceId: string) => Promise<void>;
  openAddAppDialog: (workspaceId: string) => Promise<void>;
  closeAddAppDialog: () => void;
  setAppSearchQuery: (query: string) => void;
  addAndLaunchApp: (workspaceId: string, installedAppId: string) => Promise<WorkspaceApp | null>;
  focusWorkspaceApp: (workspaceAppId: string) => Promise<WorkspaceApp | null>;
  reopenWorkspaceApp: (app: WorkspaceApp) => Promise<WorkspaceApp | null>;
  activateWorkspaceApp: (app: WorkspaceApp) => Promise<WorkspaceApp | null>;
  handleInstalledAppAction: (workspaceId: string, app: InstalledApp) => Promise<void>;
  addManualAndOpen: (workspaceId: string) => Promise<void>;
  removeWorkspaceApp: (workspaceAppId: string) => Promise<void>;
  loadWorkspaceAppWindows: (workspaceAppId: string) => Promise<void>;
  toggleWorkspaceAppWindows: (workspaceAppId: string) => Promise<void>;
  focusNativeWindow: (windowId: string, workspaceAppId: string) => Promise<WorkspaceApp | null>;
  setWorkspaceAppEmbed: (
    workspaceAppId: string,
    embedEnabled: boolean,
  ) => Promise<WorkspaceApp | null>;
  embedWorkspaceAppWindow: (
    workspaceAppId: string,
    hostBounds?: HostBounds,
  ) => Promise<EmbedWorkspaceAppResult | null>;
  releaseEmbeddedWindow: (input?: { workspaceAppId?: string }) => Promise<void>;
  clearWorkspaceApps: () => void;
  syncWorkspaceAppCount: (workspaceId: string) => number;
  clearAppError: () => void;
  reset: () => void;
};

function launchKey(workspaceId: string, installedAppId: string) {
  return `${workspaceId}\0${installedAppId}`;
}

function toCommandError(error: unknown): CommandError {
  if (error instanceof AppApiError) {
    return { code: error.code, message: userMessageForError(error) };
  }
  return { code: 'Internal', message: translate('操作失败，请重试。') };
}

function toRawCommandError(error: unknown): CommandError {
  if (error instanceof AppApiError && error.message.trim()) {
    return { code: error.code, message: error.message };
  }
  return toCommandError(error);
}

function uniqueIds(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids : [...ids, id];
}

function withoutId(ids: string[], id: string): string[] {
  return ids.filter((item) => item !== id);
}

function upsertWorkspaceApp(apps: WorkspaceApp[], next: WorkspaceApp): WorkspaceApp[] {
  const exists = apps.some((app) => app.id === next.id);
  if (!exists) {
    return [...apps, next];
  }
  return apps.map((app) => (app.id === next.id ? next : app));
}

export const initialWorkspaceAppStoreData: WorkspaceAppStoreData = {
  installedApps: [],
  appScanFolders: null,
  workspaceAppsByWorkspaceId: {},
  currentWorkspaceId: null,
  workspaceApps: [],
  appDialogOpen: false,
  appSearchQuery: '',
  installedAppsLoading: false,
  workspaceAppsLoading: false,
  workspaceAppsReadyForWorkspaceId: null,
  refreshingInstalledApps: false,
  launchingInstalledAppIds: [],
  pendingWorkspaceAppIds: [],
  windowsByWorkspaceAppId: {},
  windowsLoadingIds: [],
  expandedWorkspaceAppIds: [],
  embeddedWorkspaceAppId: null,
  pendingEmbedWorkspaceAppId: null,
  appError: null,
  alternateWindowError: null,
};

let workspaceAppsRequestSeq = 0;
let launchedDuringWorkspaceAppsLoad: WorkspaceApp[] = [];
let activeWorkspaceAppsListRequestSeq: number | null = null;
let installedAppsRequestSeq = 0;
const windowRequests = new Map<string, symbol>();
let activeScan: Promise<AppScanFolder[]> | undefined;
let embedPreviewSeq = 0;

async function scanInstalledApps(change?: ScanFolderChange): Promise<AppScanFolder[]> {
  if (change) return appApi.updateAppScanFolders(change);
  await appApi.refreshInstalledApps();
  return isMacOS() ? appApi.listAppScanFolders() : [];
}

export function currentEmbedPreviewSeq(): number {
  return embedPreviewSeq;
}

export const useWorkspaceAppStore = create<WorkspaceAppStore>((set, get) => ({
  ...initialWorkspaceAppStoreData,

  async reloadWorkspaceAppsIfCurrent(workspaceId) {
    if (get().currentWorkspaceId !== workspaceId) {
      return;
    }
    const seq = ++workspaceAppsRequestSeq;
    set({ workspaceAppsReadyForWorkspaceId: null });
    activeWorkspaceAppsListRequestSeq = seq;
    launchedDuringWorkspaceAppsLoad = [];
    try {
      const listed = await appApi.listWorkspaceApps({ workspaceId });
      if (seq !== workspaceAppsRequestSeq) {
        return;
      }
      if (get().currentWorkspaceId !== workspaceId) {
        return;
      }
      const workspaceApps = launchedDuringWorkspaceAppsLoad.reduce(upsertWorkspaceApp, listed);
      launchedDuringWorkspaceAppsLoad = [];
      activeWorkspaceAppsListRequestSeq = null;
      set({
        workspaceAppsReadyForWorkspaceId: workspaceId,
        workspaceApps,
        workspaceAppsByWorkspaceId: {
          ...get().workspaceAppsByWorkspaceId,
          [workspaceId]: workspaceApps,
        },
        workspaceAppsLoading: false,
      });
    } catch (error) {
      if (seq !== workspaceAppsRequestSeq) {
        return;
      }
      if (get().currentWorkspaceId !== workspaceId) {
        return;
      }
      launchedDuringWorkspaceAppsLoad = [];
      activeWorkspaceAppsListRequestSeq = null;
      const { [workspaceId]: _stale, ...loadedWorkspaces } = get().workspaceAppsByWorkspaceId;
      set({
        workspaceAppsLoading: false,
        workspaceAppsByWorkspaceId: loadedWorkspaces,
        appError: toCommandError(error),
      });
    }
  },

  async loadWorkspaceApps(workspaceId) {
    const seq = ++workspaceAppsRequestSeq;
    activeWorkspaceAppsListRequestSeq = seq;
    launchedDuringWorkspaceAppsLoad = [];
    const sameWorkspace = get().currentWorkspaceId === workspaceId;
    const embeddedWorkspaceAppId = get().embeddedWorkspaceAppId;
    const pendingEmbedWorkspaceAppId = get().pendingEmbedWorkspaceAppId;
    set({
      currentWorkspaceId: workspaceId,
      workspaceAppsReadyForWorkspaceId: null,
      workspaceApps: sameWorkspace ? get().workspaceApps : [],
      workspaceAppsLoading: true,
      appError: null,
      embeddedWorkspaceAppId: sameWorkspace ? embeddedWorkspaceAppId : null,
      pendingEmbedWorkspaceAppId: sameWorkspace ? pendingEmbedWorkspaceAppId : null,
    });
    if (!sameWorkspace) {
      embedPreviewSeq += 1;
      if (embeddedWorkspaceAppId || pendingEmbedWorkspaceAppId) {
        await get().releaseEmbeddedWindow();
      }
      if (seq !== workspaceAppsRequestSeq) return;
    }

    try {
      const listed = await appApi.listWorkspaceApps({ workspaceId });
      if (seq !== workspaceAppsRequestSeq) {
        return;
      }
      const workspaceApps = launchedDuringWorkspaceAppsLoad.reduce(upsertWorkspaceApp, listed);
      launchedDuringWorkspaceAppsLoad = [];
      activeWorkspaceAppsListRequestSeq = null;
      set({
        workspaceAppsReadyForWorkspaceId: workspaceId,
        workspaceApps,
        workspaceAppsByWorkspaceId: {
          ...get().workspaceAppsByWorkspaceId,
          [workspaceId]: workspaceApps,
        },
        workspaceAppsLoading: false,
      });
    } catch (error) {
      if (seq !== workspaceAppsRequestSeq) {
        return;
      }
      launchedDuringWorkspaceAppsLoad = [];
      activeWorkspaceAppsListRequestSeq = null;
      const { [workspaceId]: _stale, ...loadedWorkspaces } = get().workspaceAppsByWorkspaceId;
      set({
        workspaceAppsLoading: false,
        workspaceAppsByWorkspaceId: loadedWorkspaces,
        appError: toCommandError(error),
      });
    }
  },

  async loadInstalledApps(workspaceId) {
    const seq = ++installedAppsRequestSeq;
    const pendingScan = activeScan;
    set({ installedAppsLoading: true, appError: null });
    try {
      let installedApps = await appApi.listInstalledApps({ workspaceId });
      if (seq !== installedAppsRequestSeq) {
        return;
      }
      let folders = get().appScanFolders;
      if (pendingScan) {
        folders = await pendingScan;
        // The scan returns the global catalog without workspace membership.
        installedApps = await appApi.listInstalledApps({ workspaceId });
      } else if (isMacOS()) {
        // On first use after a restart, recheck external drives even with a cached catalog.
        const firstLoad = folders === null;
        if (firstLoad) set({ installedApps });
        folders ??= await appApi.listAppScanFolders();
        if (seq !== installedAppsRequestSeq) return;
        if (installedApps.length === 0 || (firstLoad && folders.length > 0)) {
          set({ installedApps, appScanFolders: folders });
          await get().refreshInstalledApps(workspaceId);
          return;
        }
      }
      if (seq === installedAppsRequestSeq) {
        set({
          installedApps,
          appScanFolders: folders,
          installedAppsLoading: false,
          refreshingInstalledApps: false,
        });
      }
    } catch (error) {
      if (seq !== installedAppsRequestSeq) {
        return;
      }
      set({
        installedAppsLoading: false,
        refreshingInstalledApps: false,
        appError: toCommandError(error),
      });
    }
  },

  async searchInstalledApps(query, workspaceId) {
    set({ appSearchQuery: query, installedAppsLoading: true, appError: null });
    try {
      const installedApps = await appApi.searchInstalledApps({ query, workspaceId });
      set({ installedApps, installedAppsLoading: false });
    } catch (error) {
      set({
        installedAppsLoading: false,
        appError: toCommandError(error),
      });
    }
  },

  async addAppScanFolders(workspaceId) {
    let paths: string[];
    try {
      paths = await appApi.pickAppScanFolders();
    } catch {
      set({ appError: { code: ERROR_CODES.INTERNAL, message: translate('无法打开文件选择对话框') } });
      return;
    }
    if (paths.length) await get().refreshInstalledApps(workspaceId, { add: paths });
  },

  async refreshInstalledApps(workspaceId, change) {
    const seq = ++installedAppsRequestSeq;
    set({ refreshingInstalledApps: true, appError: null });
    const scan = scanInstalledApps(change);
    activeScan = scan;
    try {
      const appScanFolders = await scan;
      if (seq !== installedAppsRequestSeq) return;
      set({ appScanFolders });
      const installedApps = await appApi.listInstalledApps({ workspaceId });
      if (seq === installedAppsRequestSeq) set({ installedApps });
    } catch (error) {
      if (seq === installedAppsRequestSeq) set({ appError: toCommandError(error) });
    } finally {
      if (activeScan === scan) activeScan = undefined;
      if (seq === installedAppsRequestSeq) {
        set({ refreshingInstalledApps: false, installedAppsLoading: false });
      }
    }
  },

  async openAddAppDialog(workspaceId) {
    set({
      appDialogOpen: true,
      appSearchQuery: '',
      appError: null,
    });
    await get().loadInstalledApps(workspaceId);
  },

  closeAddAppDialog() {
    set({ appDialogOpen: false, appSearchQuery: '' });
  },

  setAppSearchQuery(query) {
    set({ appSearchQuery: query });
  },

  async addAndLaunchApp(workspaceId, installedAppId) {
    const key = launchKey(workspaceId, installedAppId);
    if (get().launchingInstalledAppIds.includes(key)) return null;
    set({
      launchingInstalledAppIds: uniqueIds(get().launchingInstalledAppIds, key),
      appError: null,
    });

    try {
      const launched = await appApi.launchWorkspaceApp({ workspaceId, installedAppId });
      const stillCurrent = get().currentWorkspaceId === workspaceId;
      const cached = upsertWorkspaceApp(
        stillCurrent
          ? get().workspaceApps
          : (get().workspaceAppsByWorkspaceId[workspaceId] ?? []),
        launched,
      );
      const loadingCurrent = stillCurrent && get().workspaceAppsLoading;
      if (stillCurrent && activeWorkspaceAppsListRequestSeq === workspaceAppsRequestSeq) {
        launchedDuringWorkspaceAppsLoad.push(launched);
      }
      set({
        workspaceApps: stillCurrent ? cached : get().workspaceApps,
        workspaceAppsByWorkspaceId: loadingCurrent
          ? get().workspaceAppsByWorkspaceId
          : { ...get().workspaceAppsByWorkspaceId, [workspaceId]: cached },
        launchingInstalledAppIds: withoutId(get().launchingInstalledAppIds, key),
        installedApps: stillCurrent
          ? get().installedApps.map((app) =>
              app.id === installedAppId ? { ...app, alreadyInWorkspace: true } : app,
            )
          : get().installedApps,
        appDialogOpen: stillCurrent ? false : get().appDialogOpen,
      });
      if (stillCurrent && !loadingCurrent && get().workspaceAppsReadyForWorkspaceId !== workspaceId) {
        await get().reloadWorkspaceAppsIfCurrent(workspaceId);
      }
      if (get().currentWorkspaceId === workspaceId && get().expandedWorkspaceAppIds.includes(launched.id)) {
        await get().loadWorkspaceAppWindows(launched.id);
      }
      return launched;
    } catch (error) {
      const appError = toCommandError(error);
      const stillCurrent = get().currentWorkspaceId === workspaceId;
      const source = stillCurrent
        ? get().workspaceApps
        : (get().workspaceAppsByWorkspaceId[workspaceId] ?? []);
      const cached = source.map((app) =>
        app.installedAppId === installedAppId
          ? { ...app, status: statusFromErrorCode(appError.code), errorMessage: appError.message }
          : app,
      );
      set({
        launchingInstalledAppIds: withoutId(get().launchingInstalledAppIds, key),
        appError: stillCurrent ? appError : get().appError,
        workspaceApps: stillCurrent ? cached : get().workspaceApps,
        workspaceAppsByWorkspaceId: {
          ...get().workspaceAppsByWorkspaceId,
          [workspaceId]: cached,
        },
      });
      if (get().currentWorkspaceId === workspaceId) {
        await get().reloadWorkspaceAppsIfCurrent(workspaceId);
      }
      return null;
    }
  },

  async focusWorkspaceApp(workspaceAppId) {
    set({
      pendingWorkspaceAppIds: uniqueIds(get().pendingWorkspaceAppIds, workspaceAppId),
      appError: null,
    });

    try {
      const focused = await appApi.focusWorkspaceApp({ workspaceAppId });
      const workspaceId = focused.workspaceId;
      const stillCurrent = get().currentWorkspaceId === workspaceId;
      const cached = upsertWorkspaceApp(
        stillCurrent
          ? get().workspaceApps
          : (get().workspaceAppsByWorkspaceId[workspaceId] ?? []),
        focused,
      );
      set({
        workspaceApps: stillCurrent ? cached : get().workspaceApps,
        workspaceAppsByWorkspaceId: {
          ...get().workspaceAppsByWorkspaceId,
          [workspaceId]: cached,
        },
        pendingWorkspaceAppIds: withoutId(get().pendingWorkspaceAppIds, workspaceAppId),
      });
      return focused;
    } catch (error) {
      const appError = toCommandError(error);
      // A failed desktop query leaves the binding intact. Retry focus on the next click.
      const status = appError.code === ERROR_CODES.WINDOW_CLOSED ? 'closed' : 'running';
      const workspaceApps = get().workspaceApps.map<WorkspaceApp>((app) =>
        app.id === workspaceAppId
          ? {
              ...app,
              status,
              errorMessage: appError.message,
              windowTitle: status === 'closed' ? undefined : app.windowTitle,
            }
          : app,
      );
      const workspaceId = get().currentWorkspaceId;
      set({
        pendingWorkspaceAppIds: withoutId(get().pendingWorkspaceAppIds, workspaceAppId),
        appError,
        workspaceApps,
        workspaceAppsByWorkspaceId: workspaceId
          ? { ...get().workspaceAppsByWorkspaceId, [workspaceId]: workspaceApps }
          : get().workspaceAppsByWorkspaceId,
      });
      if (status === 'closed' && get().expandedWorkspaceAppIds.includes(workspaceAppId)) {
        await get().loadWorkspaceAppWindows(workspaceAppId);
      }
      return null;
    }
  },

  async reopenWorkspaceApp(app) {
    return get().addAndLaunchApp(app.workspaceId, app.installedAppId);
  },

  async activateWorkspaceApp(app) {
    if (app.status === 'launching') {
      return app;
    }
    if (canFocusWorkspaceApp(app.status)) {
      return get().focusWorkspaceApp(app.id);
    }
    return get().reopenWorkspaceApp(app);
  },

  async handleInstalledAppAction(workspaceId, app) {
    if (get().launchingInstalledAppIds.includes(launchKey(workspaceId, app.id))) {
      return;
    }

    if (app.alreadyInWorkspace) {
      const existing =
        get().workspaceApps.find((item) => item.installedAppId === app.id) ??
        get().workspaceAppsByWorkspaceId[workspaceId]?.find((item) => item.installedAppId === app.id);

      if (existing) {
        if (canFocusWorkspaceApp(existing.status)) {
          await get().focusWorkspaceApp(existing.id);
        } else {
          await get().reopenWorkspaceApp(existing);
        }
        set({ appDialogOpen: false });
        return;
      }

      await get().loadWorkspaceApps(workspaceId);
      const refreshed = get().workspaceApps.find((item) => item.installedAppId === app.id);
      if (refreshed) {
        if (canFocusWorkspaceApp(refreshed.status)) {
          await get().focusWorkspaceApp(refreshed.id);
        } else {
          await get().reopenWorkspaceApp(refreshed);
        }
        set({ appDialogOpen: false });
        return;
      }
    }

    await get().addAndLaunchApp(workspaceId, app.id);
  },

  async addManualAndOpen(workspaceId) {
    set({ appError: null });
    try {
      const path = await appApi.pickManualAppPath();
      if (!path) {
        return;
      }

      if (isMacOS()) {
        const existing = get().installedApps.find(
          (app) => app.displayPath === path && app.isAvailable !== false,
        );
        if (existing) {
          await get().handleInstalledAppAction(workspaceId, existing);
          return;
        }
      }

      const added = await appApi.addManualApp({ path });
      const catalog = await appApi.listInstalledApps({ workspaceId });
      set({ installedApps: catalog });
      const inCatalog = catalog.find((item) => item.id === added.id) ?? { ...added, alreadyInWorkspace: false };
      await get().handleInstalledAppAction(workspaceId, inCatalog);
    } catch (error) {
      set({ appError: toCommandError(error) });
    }
  },

  async removeWorkspaceApp(workspaceAppId) {
    set({
      pendingWorkspaceAppIds: uniqueIds(get().pendingWorkspaceAppIds, workspaceAppId),
      appError: null,
    });

    try {
      await appApi.removeWorkspaceApp({ workspaceAppId });
      const removed = get().workspaceApps.find((app) => app.id === workspaceAppId);
      const workspaceApps = get().workspaceApps.filter((app) => app.id !== workspaceAppId);
      const workspaceId = get().currentWorkspaceId;
      const { [workspaceAppId]: _removedWindows, ...windowsByWorkspaceAppId } =
        get().windowsByWorkspaceAppId;
      set({
        workspaceApps,
        workspaceAppsByWorkspaceId: workspaceId
          ? { ...get().workspaceAppsByWorkspaceId, [workspaceId]: workspaceApps }
          : get().workspaceAppsByWorkspaceId,
        windowsByWorkspaceAppId,
        windowsLoadingIds: withoutId(get().windowsLoadingIds, workspaceAppId),
        expandedWorkspaceAppIds: withoutId(get().expandedWorkspaceAppIds, workspaceAppId),
        pendingWorkspaceAppIds: withoutId(get().pendingWorkspaceAppIds, workspaceAppId),
        embeddedWorkspaceAppId:
          get().embeddedWorkspaceAppId === workspaceAppId ? null : get().embeddedWorkspaceAppId,
        pendingEmbedWorkspaceAppId:
          get().pendingEmbedWorkspaceAppId === workspaceAppId
            ? null
            : get().pendingEmbedWorkspaceAppId,
        installedApps: removed
          ? get().installedApps.map((app) =>
              app.id === removed.installedAppId ? { ...app, alreadyInWorkspace: false } : app,
            )
          : get().installedApps,
      });
    } catch (error) {
      set({
        pendingWorkspaceAppIds: withoutId(get().pendingWorkspaceAppIds, workspaceAppId),
        appError: toCommandError(error),
      });
    }
  },

  async loadWorkspaceAppWindows(workspaceAppId) {
    const request = Symbol();
    windowRequests.set(workspaceAppId, request);
    set({
      windowsLoadingIds: uniqueIds(get().windowsLoadingIds, workspaceAppId),
    });
    try {
      const windows = await windowApi.listWorkspaceAppWindows({ workspaceAppId });
      if (windowRequests.get(workspaceAppId) !== request) return;
      set({
        windowsByWorkspaceAppId: {
          ...get().windowsByWorkspaceAppId,
          [workspaceAppId]: windows,
        },
        windowsLoadingIds: withoutId(get().windowsLoadingIds, workspaceAppId),
      });
    } catch (error) {
      if (windowRequests.get(workspaceAppId) !== request) return;
      set({
        windowsLoadingIds: withoutId(get().windowsLoadingIds, workspaceAppId),
        appError: toCommandError(error),
      });
    } finally {
      if (windowRequests.get(workspaceAppId) === request) windowRequests.delete(workspaceAppId);
    }
  },

  async toggleWorkspaceAppWindows(workspaceAppId) {
    const expanded = get().expandedWorkspaceAppIds.includes(workspaceAppId);
    if (expanded) {
      set({
        expandedWorkspaceAppIds: withoutId(get().expandedWorkspaceAppIds, workspaceAppId),
      });
      return;
    }
    set({
      expandedWorkspaceAppIds: uniqueIds(get().expandedWorkspaceAppIds, workspaceAppId),
    });
    await get().loadWorkspaceAppWindows(workspaceAppId);
  },

  async focusNativeWindow(windowId, workspaceAppId) {
    set({
      pendingWorkspaceAppIds: uniqueIds(get().pendingWorkspaceAppIds, workspaceAppId),
      appError: null,
      alternateWindowError: null,
    });

    try {
      const focused = await windowApi.focusNativeWindow({ windowId });
      const workspaceId = focused.workspaceId;
      const stillCurrent = get().currentWorkspaceId === workspaceId;
      const cached = upsertWorkspaceApp(
        stillCurrent
          ? get().workspaceApps
          : (get().workspaceAppsByWorkspaceId[workspaceId] ?? []),
        focused,
      );
      set({
        workspaceApps: stillCurrent ? cached : get().workspaceApps,
        workspaceAppsByWorkspaceId: {
          ...get().workspaceAppsByWorkspaceId,
          [workspaceId]: cached,
        },
        pendingWorkspaceAppIds: withoutId(get().pendingWorkspaceAppIds, workspaceAppId),
      });
      await get().loadWorkspaceAppWindows(workspaceAppId);
      return focused;
    } catch (error) {
      const appError = toCommandError(error);
      set({
        pendingWorkspaceAppIds: withoutId(get().pendingWorkspaceAppIds, workspaceAppId),
        appError,
      });
      try {
        const windows = await windowApi.listWorkspaceAppWindows({ workspaceAppId });
        const hasRunning = windows.some((item) => item.status === 'running');
        const workspaceApps = get().workspaceApps.map<WorkspaceApp>((app) =>
          app.id === workspaceAppId
            ? {
                ...app,
                status: !hasRunning && appError.code === ERROR_CODES.WINDOW_CLOSED ? 'closed' : app.status,
                errorMessage: appError.message,
              }
            : app,
        );
        const workspaceId = get().currentWorkspaceId;
        set({
          windowsByWorkspaceAppId: {
            ...get().windowsByWorkspaceAppId,
            [workspaceAppId]: windows,
          },
          alternateWindowError: hasRunning && appError.code === ERROR_CODES.WINDOW_CLOSED ? appError : null,
          workspaceApps,
          workspaceAppsByWorkspaceId: workspaceId
            ? { ...get().workspaceAppsByWorkspaceId, [workspaceId]: workspaceApps }
            : get().workspaceAppsByWorkspaceId,
        });
      } catch {
        // Keep the local list; the banner already shows the focus error.
      }
      return null;
    }
  },

  async setWorkspaceAppEmbed(workspaceAppId, embedEnabled) {
    set({ appError: null });
    try {
      const updated = await appApi.setWorkspaceAppEmbed({ workspaceAppId, embedEnabled });
      const workspaceId = updated.workspaceId;
      const stillCurrent = get().currentWorkspaceId === workspaceId;
      const cached = upsertWorkspaceApp(
        stillCurrent
          ? get().workspaceApps
          : (get().workspaceAppsByWorkspaceId[workspaceId] ?? []),
        updated,
      );
      set({
        workspaceApps: stillCurrent ? cached : get().workspaceApps,
        workspaceAppsByWorkspaceId: {
          ...get().workspaceAppsByWorkspaceId,
          [workspaceId]: cached,
        },
        embeddedWorkspaceAppId:
          !embedEnabled && get().embeddedWorkspaceAppId === workspaceAppId
            ? null
            : get().embeddedWorkspaceAppId,
        pendingEmbedWorkspaceAppId:
          !embedEnabled && get().pendingEmbedWorkspaceAppId === workspaceAppId
            ? null
            : get().pendingEmbedWorkspaceAppId,
      });
      return updated;
    } catch (error) {
      set({ appError: toCommandError(error) });
      return null;
    }
  },

  async embedWorkspaceAppWindow(workspaceAppId, hostBounds) {
    const alreadyEmbedded =
      get().embeddedWorkspaceAppId === workspaceAppId && get().pendingEmbedWorkspaceAppId === null;

    if (alreadyEmbedded) {
      const seq = embedPreviewSeq;
      const bounds = hostBounds ?? queryEmbedHostBounds();
      try {
        const result = await appApi.embedWorkspaceAppWindow({
          workspaceAppId,
          hostBounds: bounds,
          previewSeq: seq,
        });
        if (seq !== embedPreviewSeq || get().embeddedWorkspaceAppId !== workspaceAppId) {
          if (result.embedded) {
            await appApi.releaseEmbeddedWindow({ workspaceAppId, throughPreviewSeq: seq });
          }
          return result;
        }
        if (!result.embedded) {
          set({
            pendingEmbedWorkspaceAppId: null,
            embeddedWorkspaceAppId: null,
            appError: result.reason
              ? { code: ERROR_CODES.VALIDATION, message: result.reason }
              : null,
          });
        }
        return result;
      } catch (error) {
        if (seq !== embedPreviewSeq) {
          return null;
        }
        if (get().embeddedWorkspaceAppId === workspaceAppId) {
          set({
            pendingEmbedWorkspaceAppId: null,
            embeddedWorkspaceAppId: null,
            appError: toRawCommandError(error),
          });
        }
        return null;
      }
    }

    const seq = ++embedPreviewSeq;
    const clearStalePending = () => {
      if (get().pendingEmbedWorkspaceAppId !== workspaceAppId) {
        set({ pendingWorkspaceAppIds: withoutId(get().pendingWorkspaceAppIds, workspaceAppId) });
      }
    };
    set({
      pendingWorkspaceAppIds: uniqueIds(get().pendingWorkspaceAppIds, workspaceAppId),
      pendingEmbedWorkspaceAppId: workspaceAppId,
      appError: null,
    });

    let bounds = hostBounds;
    if (!bounds && typeof window !== 'undefined') {
      bounds = await waitForEmbedHostBounds();
    }
    if (seq !== embedPreviewSeq) {
      clearStalePending();
      return null;
    }

    try {
      const result = await appApi.embedWorkspaceAppWindow({
        workspaceAppId,
        hostBounds: bounds,
        previewSeq: seq,
      });
      if (seq !== embedPreviewSeq) {
        clearStalePending();
        if (result.embedded) {
          await appApi.releaseEmbeddedWindow({ workspaceAppId, throughPreviewSeq: seq });
        }
        return result;
      }
      const workspaceId = result.workspaceApp.workspaceId;
      const stillCurrent = get().currentWorkspaceId === workspaceId;
      const cached = upsertWorkspaceApp(
        stillCurrent
          ? get().workspaceApps
          : (get().workspaceAppsByWorkspaceId[workspaceId] ?? []),
        result.workspaceApp,
      );
      set({
        workspaceApps: cached,
        workspaceAppsByWorkspaceId: {
          ...get().workspaceAppsByWorkspaceId,
          [workspaceId]: cached,
        },
        pendingWorkspaceAppIds: withoutId(get().pendingWorkspaceAppIds, workspaceAppId),
        pendingEmbedWorkspaceAppId: null,
        embeddedWorkspaceAppId: result.embedded ? workspaceAppId : null,
        appError: result.reason ? { code: ERROR_CODES.VALIDATION, message: result.reason } : null,
      });
      return result;
    } catch (error) {
      if (seq !== embedPreviewSeq) {
        clearStalePending();
        return null;
      }
      set({
        pendingWorkspaceAppIds: withoutId(get().pendingWorkspaceAppIds, workspaceAppId),
        pendingEmbedWorkspaceAppId: null,
        embeddedWorkspaceAppId: null,
        appError: toRawCommandError(error),
      });
      return null;
    }
  },

  async releaseEmbeddedWindow(input?: { workspaceAppId?: string }) {
    const throughPreviewSeq = embedPreviewSeq;
    const exitSeq = ++embedPreviewSeq;
    set({
      embeddedWorkspaceAppId: null,
      pendingEmbedWorkspaceAppId: null,
    });
    try {
      await appApi.releaseEmbeddedWindow({ ...input, throughPreviewSeq });
    } catch (error) {
      if (exitSeq === embedPreviewSeq) {
        set({ appError: toRawCommandError(error) });
      }
    }
  },

  clearWorkspaceApps() {
    workspaceAppsRequestSeq += 1;
    embedPreviewSeq += 1;
    if (get().embeddedWorkspaceAppId || get().pendingEmbedWorkspaceAppId) {
      void get().releaseEmbeddedWindow();
    }
    set({
      currentWorkspaceId: null,
      workspaceApps: [],
      workspaceAppsLoading: false,
      workspaceAppsReadyForWorkspaceId: null,
      embeddedWorkspaceAppId: null,
      pendingEmbedWorkspaceAppId: null,
    });
  },

  syncWorkspaceAppCount(workspaceId) {
    return get().workspaceAppsByWorkspaceId[workspaceId]?.length ?? get().workspaceApps.length;
  },

  clearAppError() {
    set({ appError: null });
  },

  reset() {
    windowRequests.clear();
    workspaceAppsRequestSeq += 1;
    launchedDuringWorkspaceAppsLoad = [];
    activeWorkspaceAppsListRequestSeq = null;
    installedAppsRequestSeq += 1;
    activeScan = undefined;
    embedPreviewSeq += 1;
    set({ ...initialWorkspaceAppStoreData });
  },
}));
