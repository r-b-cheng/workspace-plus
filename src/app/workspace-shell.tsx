import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { isExiting } from '@/app/exit';
import { useTranslation } from '@/lib/i18n';
import { AddAppDialog } from '@/features/apps/components/add-app-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { CurrentWorkspaceHeader } from '@/features/apps/components/current-workspace-header';
import { useWorkspaceAppStore } from '@/features/apps/store/workspace-app-store';
import { useMenuSearch } from '@/features/menu-search/use-menu-search';
import { EmbedPreviewHost } from '@/features/windows/components/embed-preview-host';
import { useWindowsChangedBridge } from '@/features/windows/listen-windows-changed';
import { WhiteboardPanel } from '@/features/canvas/components/whiteboard-panel';
import { useCanvasStore } from '@/features/canvas/store/canvas-store';
import { settingsApi } from '@/features/api/settings-api';
import { toAppApiError } from '@/features/api/tauri-client';
import { QuickSwitchPanel, useQuickSwitchBridge } from '@/features/quick-switch';
import { SettingsDialog } from '@/features/settings/components/settings-dialog';
import { AppUpdates } from '@/features/updates/app-updates';
import { CreateWorkspaceDialog } from '@/features/workspaces/components/create-workspace-dialog';
import { DeleteWorkspaceDialog } from '@/features/workspaces/components/delete-workspace-dialog';
import { EmptyWorkspacesState } from '@/features/workspaces/components/empty-workspaces-state';
import { RenameWorkspaceDialog } from '@/features/workspaces/components/rename-workspace-dialog';
import { WorkspaceMenu } from '@/features/workspaces/components/workspace-menu';
import { WorkspaceResources } from '@/features/workspaces/components/workspace-resources';
import { WorkspaceSidebar } from '@/features/workspaces/components/workspace-sidebar';
import { useWorkspaceStore } from '@/features/workspaces/store/workspace-store';
import { isWindowClosedError, userMessageForError } from '@/lib/errors';
import type { AppSettings, WorkspaceApp, WorkspaceView } from '@/lib/types';

function settingsCommandErrorMessage(error: unknown): string {
  const err = toAppApiError(error);
  return err.message.trim() || userMessageForError(err);
}

export function WorkspaceShell() {
  const t = useTranslation();
  useQuickSwitchBridge();
  useWindowsChangedBridge();
  const workspaces = useWorkspaceStore((state) => state.workspaces);
  const selectedWorkspaceId = useWorkspaceStore((state) => state.selectedWorkspaceId);
  const workspaceLoading = useWorkspaceStore((state) => state.workspaceLoading);
  const workspaceMutating = useWorkspaceStore((state) => state.workspaceMutating);
  const workspaceError = useWorkspaceStore((state) => state.workspaceError);
  const createDialogOpen = useWorkspaceStore((state) => state.createDialogOpen);
  const renameWorkspaceId = useWorkspaceStore((state) => state.renameWorkspaceId);
  const deleteWorkspaceId = useWorkspaceStore((state) => state.deleteWorkspaceId);
  const loadWorkspaces = useWorkspaceStore((state) => state.loadWorkspaces);
  const createWorkspace = useWorkspaceStore((state) => state.createWorkspace);
  const selectWorkspace = useWorkspaceStore((state) => state.selectWorkspace);
  const renameWorkspace = useWorkspaceStore((state) => state.renameWorkspace);
  const deleteWorkspace = useWorkspaceStore((state) => state.deleteWorkspace);
  const patchWorkspace = useWorkspaceStore((state) => state.patchWorkspace);
  const openCreateDialog = useWorkspaceStore((state) => state.openCreateDialog);
  const closeCreateDialog = useWorkspaceStore((state) => state.closeCreateDialog);
  const openRenameDialog = useWorkspaceStore((state) => state.openRenameDialog);
  const closeRenameDialog = useWorkspaceStore((state) => state.closeRenameDialog);
  const openDeleteDialog = useWorkspaceStore((state) => state.openDeleteDialog);
  const closeDeleteDialog = useWorkspaceStore((state) => state.closeDeleteDialog);

  const workspaceApps = useWorkspaceAppStore((state) => state.workspaceApps);
  const installedApps = useWorkspaceAppStore((state) => state.installedApps);
  const appScanFolders = useWorkspaceAppStore((state) => state.appScanFolders);
  const addAppScanFolders = useWorkspaceAppStore((state) => state.addAppScanFolders);
  const appDialogOpen = useWorkspaceAppStore((state) => state.appDialogOpen);
  const appSearchQuery = useWorkspaceAppStore((state) => state.appSearchQuery);
  const installedAppsLoading = useWorkspaceAppStore((state) => state.installedAppsLoading);
  const workspaceAppsLoading = useWorkspaceAppStore((state) => state.workspaceAppsLoading);
  const refreshingInstalledApps = useWorkspaceAppStore((state) => state.refreshingInstalledApps);
  const launchingInstalledAppKeys = useWorkspaceAppStore((state) => state.launchingInstalledAppIds);
  const launchingInstalledAppIds = launchingInstalledAppKeys
    .filter((key) => key.startsWith(`${selectedWorkspaceId}\0`))
    .map((key) => key.slice(`${selectedWorkspaceId}\0`.length));
  const pendingWorkspaceAppIds = useWorkspaceAppStore((state) => state.pendingWorkspaceAppIds);
  const appError = useWorkspaceAppStore((state) => state.appError);
  const clearAppError = useWorkspaceAppStore((state) => state.clearAppError);
  const alternateWindowError = useWorkspaceAppStore((state) => state.alternateWindowError);
  const loadWorkspaceApps = useWorkspaceAppStore((state) => state.loadWorkspaceApps);
  const clearWorkspaceApps = useWorkspaceAppStore((state) => state.clearWorkspaceApps);
  const openAddAppDialog = useWorkspaceAppStore((state) => state.openAddAppDialog);
  const closeAddAppDialog = useWorkspaceAppStore((state) => state.closeAddAppDialog);
  const setAppSearchQuery = useWorkspaceAppStore((state) => state.setAppSearchQuery);
  const handleInstalledAppAction = useWorkspaceAppStore((state) => state.handleInstalledAppAction);
  const refreshInstalledApps = useWorkspaceAppStore((state) => state.refreshInstalledApps);
  const addManualAndOpen = useWorkspaceAppStore((state) => state.addManualAndOpen);
  const activateWorkspaceApp = useWorkspaceAppStore((state) => state.activateWorkspaceApp);
  const reopenWorkspaceApp = useWorkspaceAppStore((state) => state.reopenWorkspaceApp);
  const removeWorkspaceApp = useWorkspaceAppStore((state) => state.removeWorkspaceApp);
  const syncWorkspaceAppCount = useWorkspaceAppStore((state) => state.syncWorkspaceAppCount);
  const embeddedWorkspaceAppId = useWorkspaceAppStore((state) => state.embeddedWorkspaceAppId);
  const pendingEmbedWorkspaceAppId = useWorkspaceAppStore((state) => state.pendingEmbedWorkspaceAppId);
  const releaseEmbeddedWindow = useWorkspaceAppStore((state) => state.releaseEmbeddedWindow);

  const saveStatus = useCanvasStore((state) => state.saveStatus);
  const lastSavedAt = useCanvasStore((state) => state.lastSavedAt);
  const loadCanvas = useCanvasStore((state) => state.loadCanvas);
  const clearCanvas = useCanvasStore((state) => state.clearCanvas);
  const retrySave = useCanvasStore((state) => state.retrySave);

  const windowClosedReturnFocusRef = useRef<HTMLElement | null>(null);
  const windowClosedReturnCardRef = useRef<HTMLElement | null>(null);
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [appSettings, setAppSettings] = useState<AppSettings | null>(null);
  const [settingsSubmitting, setSettingsSubmitting] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  const selectedWorkspace = useMemo(
    () => workspaces.find((workspace) => workspace.id === selectedWorkspaceId) ?? null,
    [selectedWorkspaceId, workspaces],
  );
  const renameTarget = workspaces.find((workspace) => workspace.id === renameWorkspaceId) ?? null;
  const deleteTarget = workspaces.find((workspace) => workspace.id === deleteWorkspaceId) ?? null;
  const workspaceView: WorkspaceView =
    selectedWorkspace && (embeddedWorkspaceAppId || pendingEmbedWorkspaceAppId)
      ? 'preview'
      : 'dispatcher';

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      await loadWorkspaces();
      if (cancelled) {
        return;
      }
      const workspaceId = useWorkspaceStore.getState().selectedWorkspaceId;
      if (workspaceId) {
        await Promise.all([loadWorkspaceApps(workspaceId), loadCanvas(workspaceId)]);
        useWorkspaceStore.getState().patchWorkspace(workspaceId, {
          appCount: useWorkspaceAppStore.getState().syncWorkspaceAppCount(workspaceId),
        });
      } else {
        clearWorkspaceApps();
        clearCanvas();
      }
      if (!cancelled) {
        setWorkspaceReady(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [clearCanvas, clearWorkspaceApps, loadCanvas, loadWorkspaceApps, loadWorkspaces]);

  const syncAppCount = useCallback(
    (workspaceId: string) => {
      patchWorkspace(workspaceId, { appCount: syncWorkspaceAppCount(workspaceId) });
    },
    [patchWorkspace, syncWorkspaceAppCount],
  );

  const handleSelectWorkspace = useCallback(
    async (workspaceId: string) => {
      if (isExiting()) return;
      await loadCanvas(workspaceId);
      if (useCanvasStore.getState().workspaceId !== workspaceId) {
        return;
      }
      await Promise.all([selectWorkspace(workspaceId), loadWorkspaceApps(workspaceId)]);
      syncAppCount(workspaceId);
    },
    [loadCanvas, loadWorkspaceApps, selectWorkspace, syncAppCount],
  );

  useMenuSearch(workspaceReady, handleSelectWorkspace);

  const handleCreated = useCallback(
    async (values: { name: string; color: string }) => {
      const workspace = await createWorkspace(values);
      await Promise.all([loadWorkspaceApps(workspace.id), loadCanvas(workspace.id)]);
      syncAppCount(workspace.id);
    },
    [createWorkspace, loadCanvas, loadWorkspaceApps, syncAppCount],
  );

  const handleDeleted = useCallback(async () => {
    if (!deleteWorkspaceId) {
      return;
    }
    await deleteWorkspace(deleteWorkspaceId);
    if (useCanvasStore.getState().workspaceId === deleteWorkspaceId) clearCanvas();
    const nextId = useWorkspaceStore.getState().selectedWorkspaceId;
    if (nextId) {
      await Promise.all([loadWorkspaceApps(nextId), loadCanvas(nextId)]);
      syncAppCount(nextId);
    } else {
      clearWorkspaceApps();
      clearCanvas();
    }
  }, [clearCanvas, clearWorkspaceApps, deleteWorkspace, deleteWorkspaceId, loadCanvas, loadWorkspaceApps, syncAppCount]);

  const handleAddApp = useCallback(() => {
    if (!selectedWorkspaceId) {
      return;
    }
    void openAddAppDialog(selectedWorkspaceId);
  }, [openAddAppDialog, selectedWorkspaceId]);

  const handleRemoveApp = useCallback(
    async (app: WorkspaceApp) => {
      await removeWorkspaceApp(app.id);
      syncAppCount(app.workspaceId);
    },
    [removeWorkspaceApp, syncAppCount],
  );

  const handleOpenSettings = useCallback(async () => {
    setSettingsOpen(true);
    setSettingsError(null);
    try {
      const settings = await settingsApi.getAppSettings();
      setAppSettings(settings);
    } catch (error) {
      setSettingsError(settingsCommandErrorMessage(error));
    }
  }, []);

  const handleSaveSettings = useCallback(async (quickSwitchShortcut: string) => {
    setSettingsSubmitting(true);
    setSettingsError(null);
    try {
      const settings = await settingsApi.updateAppSettings({ quickSwitchShortcut });
      setAppSettings(settings);
    } catch (error) {
      setSettingsError(settingsCommandErrorMessage(error));
    } finally {
      setSettingsSubmitting(false);
    }
  }, []);

  return (
    <main
      className="flex h-screen overflow-hidden bg-background text-foreground"
      data-testid="workspace-shell"
      onClickCapture={(event) => {
        if (event.target instanceof Element && event.target.closest('[data-slot="dialog-content"], [data-slot="dialog-overlay"]')) {
          return;
        }
        const button = event.target instanceof Element ? event.target.closest('button') : null;
        const appId = button?.closest<HTMLElement>('[data-workspace-app-card-id]')?.dataset.workspaceAppCardId;
        windowClosedReturnFocusRef.current = button;
        windowClosedReturnCardRef.current = button?.closest<HTMLElement>('article[data-workspace-app-card-id]')
          ?? (appId
            ? Array.from(document.querySelectorAll<HTMLElement>('article[data-workspace-app-card-id]'))
              .find((card) => card.dataset.workspaceAppCardId === appId) ?? null
            : null);
      }}
    >
      <WorkspaceSidebar
        workspaces={workspaces}
        selectedWorkspaceId={selectedWorkspaceId}
        onCreate={openCreateDialog}
        onSelect={handleSelectWorkspace}
        onSettings={handleOpenSettings}
      />
      <section
        className="flex min-h-0 min-w-0 flex-1 flex-col"
        data-testid="workspace-surface"
        data-workspace-view={workspaceView}
      >
        <CurrentWorkspaceHeader
          onAddApp={selectedWorkspace ? handleAddApp : undefined}
          appsLoading={workspaceAppsLoading}
          saveStatus={saveStatus}
          lastSavedAt={lastSavedAt}
          onRetrySave={() => void retrySave()}
        >
          {selectedWorkspace && (
            <WorkspaceMenu
              key={selectedWorkspace.id}
              workspace={selectedWorkspace}
              workspaces={workspaces}
              onSelect={handleSelectWorkspace}
              onCreate={openCreateDialog}
              onManageResources={() => setResourcesOpen(true)}
              onRename={openRenameDialog}
              onDelete={openDeleteDialog}
            />
          )}
        </CurrentWorkspaceHeader>

        {workspaceError && (
          <p role="alert" className="mx-4 max-h-20 shrink-0 overflow-auto rounded-lg bg-destructive/10 px-3 py-2 text-sm break-words text-destructive">
            {workspaceError.message}
          </p>
        )}
        {appError && !isWindowClosedError(appError) && (
          <p
            role="alert"
            className="mx-4 max-h-20 shrink-0 overflow-auto rounded-lg bg-destructive/10 px-3 py-2 text-sm break-words text-destructive"
            data-testid="app-error-banner"
          >
            {appError.message}
          </p>
        )}

        {resourcesOpen && selectedWorkspace && (
          <WorkspaceResources
            key={selectedWorkspace.id}
            onClose={() => setResourcesOpen(false)}
            onAddApp={handleAddApp}
            onRemoveApp={handleRemoveApp}
          />
        )}

        {workspaceLoading && workspaces.length === 0 ? (
          <p role="status" className="m-auto text-sm text-muted-foreground">{t('正在加载工作区…')}</p>
        ) : !selectedWorkspace ? (
          <EmptyWorkspacesState onCreate={openCreateDialog} />
        ) : (
          <div className="relative isolate min-h-0 min-w-0 flex-1">
            <div
              className={`absolute inset-0 ${workspaceView === 'preview' ? 'invisible pointer-events-none' : ''}`}
              inert={workspaceView === 'preview'}
            >
              <WhiteboardPanel
                workspaceId={selectedWorkspace.id}
                workspaceName={selectedWorkspace.name}
                previewActive={workspaceView === 'preview'}
                resourcesReady={!workspaceAppsLoading &&
                  useWorkspaceAppStore.getState().currentWorkspaceId === selectedWorkspace.id &&
                  useWorkspaceAppStore.getState().workspaceAppsReadyForWorkspaceId === selectedWorkspace.id}
                workspaceApps={workspaceApps}
                pendingAppIds={[...pendingWorkspaceAppIds, ...workspaceApps
                  .filter((app) => launchingInstalledAppIds.includes(app.installedAppId))
                  .map((app) => app.id)]}
                onActivateApp={activateWorkspaceApp}
                onReopenApp={reopenWorkspaceApp}
                onRemoveApp={handleRemoveApp}
                onAddApp={handleAddApp}
              />
            </div>
            {workspaceView === 'preview' && (
              <div className="absolute inset-0 flex">
                <EmbedPreviewHost
                  active
                  pending={Boolean(pendingEmbedWorkspaceAppId) && !embeddedWorkspaceAppId}
                  onExit={() => void releaseEmbeddedWindow()}
                />
              </div>
            )}
          </div>
        )}
      </section>

      <Dialog
        open={Boolean(appError && isWindowClosedError(appError))}
        onOpenChange={(open) => {
          if (!open) clearAppError();
        }}
      >
        <DialogContent
          data-testid="window-closed-dialog"
          className="nokey sm:max-w-md"
          onOpenAutoFocus={() => {
            windowClosedReturnFocusRef.current ??= document.activeElement instanceof HTMLElement
              ? document.activeElement : null;
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const reopen = windowClosedReturnCardRef.current?.querySelector<HTMLElement>(
              '[data-testid^="workspace-app-reopen-button-"]',
            );
            const original = windowClosedReturnFocusRef.current;
            const card = windowClosedReturnCardRef.current;
            const fallback = card?.isConnected
              ? card.querySelector<HTMLElement>('[data-testid="workspace-app-windows-toggle"]')
                ?? card.querySelector<HTMLElement>('[data-testid="workspace-app-activate-button"]')
              : null;
            (card?.classList.contains('studio-resource') && original?.isConnected
              ? original
              : reopen ?? (original?.isConnected ? original : fallback))?.focus();
            windowClosedReturnFocusRef.current = null;
            windowClosedReturnCardRef.current = null;
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('窗口已关闭')}</DialogTitle>
            <DialogDescription>
              {appError === alternateWindowError
                ? t('所选窗口已关闭，可以切换到其他窗口。')
                : t('当前任务没有可用窗口，可以重新打开。')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" onClick={clearAppError}>{t('知道了')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CreateWorkspaceDialog
        open={createDialogOpen}
        submitting={workspaceMutating}
        errorMessage={createDialogOpen ? workspaceError?.message : null}
        onOpenChange={(open) => (open ? openCreateDialog() : closeCreateDialog())}
        onSubmit={handleCreated}
      />

      <SettingsDialog
        open={settingsOpen}
        settings={appSettings}
        submitting={settingsSubmitting}
        errorMessage={settingsError}
        onOpenChange={(open) => {
          setSettingsOpen(open);
          if (!open) {
            setSettingsError(null);
          }
        }}
        onSubmit={handleSaveSettings}
      />

      <RenameWorkspaceDialog
        open={Boolean(renameWorkspaceId)}
        currentName={renameTarget?.name}
        submitting={workspaceMutating}
        errorMessage={renameWorkspaceId ? workspaceError?.message : null}
        onOpenChange={(open) => {
          if (!open) {
            closeRenameDialog();
          }
        }}
        onSubmit={async (name) => {
          if (renameWorkspaceId) {
            await renameWorkspace(renameWorkspaceId, name);
          }
        }}
      />

      <DeleteWorkspaceDialog
        open={Boolean(deleteWorkspaceId)}
        workspaceName={deleteTarget?.name}
        submitting={workspaceMutating}
        errorMessage={deleteWorkspaceId ? workspaceError?.message : null}
        onOpenChange={(open) => {
          if (!open) {
            closeDeleteDialog();
          }
        }}
        onConfirm={handleDeleted}
      />

      <QuickSwitchPanel />
      <AppUpdates settingsOpen={settingsOpen} />

      <AddAppDialog
        open={appDialogOpen}
        query={appSearchQuery}
        apps={installedApps}
        scanFolders={appScanFolders ?? []}
        onAddScanFolders={() => {
          if (selectedWorkspaceId) void addAppScanFolders(selectedWorkspaceId);
        }}
        onRemoveScanFolder={(path) => {
          if (selectedWorkspaceId) void refreshInstalledApps(selectedWorkspaceId, { remove: path });
        }}
        loading={installedAppsLoading}
        refreshing={refreshingInstalledApps}
        launchingAppIds={launchingInstalledAppIds}
        errorMessage={appError?.message}
        onOpenChange={(open) => (open ? undefined : closeAddAppDialog())}
        onQueryChange={setAppSearchQuery}
        onSelect={(app) => {
          if (selectedWorkspaceId) {
            void handleInstalledAppAction(selectedWorkspaceId, app).then(() => {
              syncAppCount(selectedWorkspaceId);
            });
          }
        }}
        onRefresh={() => {
          if (selectedWorkspaceId) {
            void refreshInstalledApps(selectedWorkspaceId);
          }
        }}
        onAddManual={() => {
          if (selectedWorkspaceId) {
            void addManualAndOpen(selectedWorkspaceId).then(() => syncAppCount(selectedWorkspaceId));
          }
        }}
      />
    </main>
  );
}
