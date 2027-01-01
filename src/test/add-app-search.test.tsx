import { open } from '@tauri-apps/plugin-dialog';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appApi } from '@/features/api/app-api';
import { AddAppDialog } from '@/features/apps/components/add-app-dialog';
import { AppSearchResults, filterInstalledApps } from '@/features/apps/components/app-search-results';
import { useWorkspaceAppStore } from '@/features/apps/store/workspace-app-store';
import type { InstalledApp } from '@/lib/types';
import { mockInstalledApp, mockWorkspaceApp } from '@/test/fixtures';

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));

const installedApps = [
  mockInstalledApp({
    id: 'chrome',
    name: 'Chrome',
    alreadyInWorkspace: true,
    displayPath: 'C:\\Apps\\chrome.lnk',
  }),
  mockInstalledApp({
    id: 'code',
    name: 'VS Code',
    alreadyInWorkspace: false,
    category: '编辑器',
    displayPath: 'C:\\Apps\\Code.exe',
  }),
  mockInstalledApp({
    id: 'notes',
    name: 'Notes',
    alreadyInWorkspace: false,
    displayPath: 'C:\\Apps\\notes.exe',
  }),
];

describe('添加软件搜索与已加入状态', () => {
  beforeEach(() => {
    vi.spyOn(appApi, 'listAppScanFolders').mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useWorkspaceAppStore.getState().reset();
  });

  it('macOS 首次打开自动扫描，按工作区重新读取，后续打开复用缓存', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    const safari = mockInstalledApp({
      id: 'safari',
      name: 'Safari',
      platform: 'macos',
      source: 'commonPath',
      displayPath: '/Applications/Safari.app',
    });
    const bound = { ...safari, alreadyInWorkspace: true };
    const list = vi.spyOn(appApi, 'listInstalledApps')
      .mockResolvedValueOnce([])
      .mockResolvedValue([bound]);
    const scan = vi.spyOn(appApi, 'refreshInstalledApps').mockResolvedValue([safari]);
    const store = useWorkspaceAppStore.getState();

    await store.openAddAppDialog('ws-1');
    expect(list).toHaveBeenLastCalledWith({ workspaceId: 'ws-1' });
    const { installedApps } = useWorkspaceAppStore.getState();
    expect(filterInstalledApps(installedApps, 'safari')).toEqual([bound]);
    store.closeAddAppDialog();
    await store.openAddAppDialog('ws-1');
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it('macOS 打开已有手动条目的列表和选择已收录的应用时避免重复添加', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    const path = '/Applications/Safari.app';
    const manual = mockInstalledApp({
      source: 'manualPath',
      platform: 'macos',
      displayPath: path,
      alreadyInWorkspace: true,
    });
    vi.spyOn(appApi, 'listInstalledApps').mockResolvedValue([manual]);
    const scan = vi.spyOn(appApi, 'refreshInstalledApps').mockResolvedValue([]);
    vi.spyOn(appApi, 'pickManualAppPath').mockResolvedValue(path);
    const add = vi.spyOn(appApi, 'addManualApp').mockResolvedValue(manual);
    const running = mockWorkspaceApp({ installedAppId: manual.id, status: 'running' });
    const focus = vi.spyOn(appApi, 'focusWorkspaceApp').mockResolvedValue(running);
    useWorkspaceAppStore.setState({ workspaceApps: [running], currentWorkspaceId: 'ws-1' });
    const store = useWorkspaceAppStore.getState();

    await store.openAddAppDialog('ws-1');
    await store.addManualAndOpen('ws-1');
    expect(scan).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
    expect(focus).toHaveBeenCalledWith({ workspaceAppId: running.id });
  });

  it('macOS 扫描失败后允许重试', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    vi.spyOn(appApi, 'listInstalledApps').mockResolvedValue([]);
    const scan = vi.spyOn(appApi, 'refreshInstalledApps')
      .mockRejectedValueOnce(new Error())
      .mockResolvedValue([]);
    const store = useWorkspaceAppStore.getState();

    await store.openAddAppDialog('ws-1');
    expect(useWorkspaceAppStore.getState()).toMatchObject({
      installedApps: [],
      installedAppsLoading: false,
      appError: { code: 'Internal' },
    });
    await store.refreshInstalledApps('ws-1');
    expect(scan).toHaveBeenCalledTimes(2);
    expect(useWorkspaceAppStore.getState().appError).toBeNull();
  });

  it('macOS 扫描期间切换工作区时共享扫描并保留最新工作区的结果', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    let finishScan!: () => void;
    const pending = new Promise<InstalledApp[]>((resolve) => {
      finishScan = () => resolve([]);
    });
    const scan = vi.spyOn(appApi, 'refreshInstalledApps').mockReturnValue(pending);
    vi.spyOn(appApi, 'listInstalledApps')
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockImplementation(async ({ workspaceId } = {}) => [
        mockInstalledApp({ source: 'commonPath', alreadyInWorkspace: workspaceId === 'ws-2' }),
      ]);
    const store = useWorkspaceAppStore.getState();
    const first = store.loadInstalledApps('ws-1');
    await vi.waitFor(() => expect(scan).toHaveBeenCalled());
    const second = store.loadInstalledApps('ws-2');
    finishScan();
    await Promise.all([first, second]);
    expect(scan).toHaveBeenCalledTimes(1);
    expect(useWorkspaceAppStore.getState().installedApps[0]?.alreadyInWorkspace).toBe(true);
  });

  it('Windows 空列表仍由用户手动刷新', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    vi.spyOn(appApi, 'listInstalledApps').mockResolvedValue([]);
    const scan = vi.spyOn(appApi, 'refreshInstalledApps').mockResolvedValue([]);
    await useWorkspaceAppStore.getState().openAddAppDialog('ws-1');
    expect(scan).not.toHaveBeenCalled();
    expect(appApi.listAppScanFolders).not.toHaveBeenCalled();
  });

  it('macOS 重启后首次打开会重新扫描已保存的目录，即使已有缓存', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    vi.mocked(appApi.listAppScanFolders).mockResolvedValue([{ path: '/Volumes/SSD', status: 'complete' }]);
    vi.spyOn(appApi, 'listInstalledApps').mockResolvedValue(installedApps);
    const scan = vi.spyOn(appApi, 'refreshInstalledApps').mockResolvedValue([]);
    const store = useWorkspaceAppStore.getState();
    await store.openAddAppDialog('ws-1');
    store.closeAddAppDialog();
    await store.openAddAppDialog('ws-1');
    expect(scan).toHaveBeenCalledTimes(1);
    expect(useWorkspaceAppStore.getState().appScanFolders?.[0].path).toBe('/Volumes/SSD');
  });

  it('macOS 目录保存失败时可重试并保留原目录和搜索结果', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    const folders = [{ path: '/Volumes/SSD', status: 'complete' as const }];
    useWorkspaceAppStore.setState({ installedApps, appScanFolders: folders });
    vi.spyOn(appApi, 'updateAppScanFolders').mockRejectedValue(new Error('save failed'));
    await useWorkspaceAppStore.getState().refreshInstalledApps('ws-1', { remove: folders[0].path });
    expect(useWorkspaceAppStore.getState()).toMatchObject({
      installedApps,
      appScanFolders: folders,
      refreshingInstalledApps: false,
      appError: { code: 'Internal' },
    });
  });

  it('macOS 多选目录后可按路径搜索并添加应用，也可移除离线目录', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    const paths = ['/Volumes/SSD/Apps', '/Volumes/Backup'];
    vi.mocked(open).mockReset().mockResolvedValueOnce(null).mockResolvedValueOnce(paths);
    const update = vi.spyOn(appApi, 'updateAppScanFolders')
      .mockResolvedValueOnce([{ path: paths[0], status: 'complete' }, { path: paths[1], status: 'unavailable' }])
      .mockResolvedValueOnce([{ path: paths[0], status: 'complete' }]);
    const editor = mockInstalledApp({
      id: 'editor', name: 'Editor', platform: 'macos', displayPath: paths[0] + '/Editor.app',
      alreadyInWorkspace: false,
    });
    vi.spyOn(appApi, 'listInstalledApps').mockResolvedValue([editor]);
    const launch = vi.spyOn(appApi, 'launchWorkspaceApp').mockResolvedValue(mockWorkspaceApp());
    useWorkspaceAppStore.setState({ currentWorkspaceId: 'ws-1' });
    function ConnectedDialog() {
      const store = useWorkspaceAppStore();
      return (
        <AddAppDialog
          open
          query={store.appSearchQuery}
          apps={store.installedApps}
          scanFolders={store.appScanFolders ?? []}
          onOpenChange={vi.fn()}
          onQueryChange={store.setAppSearchQuery}
          onAddScanFolders={() => void store.addAppScanFolders('ws-1')}
          onRemoveScanFolder={(remove) => void store.refreshInstalledApps('ws-1', { remove })}
          onSelect={(app) => void store.handleInstalledAppAction('ws-1', app)}
          onRefresh={vi.fn()}
          onAddManual={vi.fn()}
        />
      );
    }
    const { unmount } = render(<ConnectedDialog />);
    const user = userEvent.setup();
    const add = screen.getByRole('button', { name: '添加扫描目录' });
    await user.click(add);
    expect(update).not.toHaveBeenCalled();
    await user.click(add);
    expect(open).toHaveBeenCalledWith({ directory: true, multiple: true });
    expect(update).toHaveBeenCalledWith({ add: paths });
    expect(screen.getByRole('status')).toHaveTextContent('无法访问');
    await user.click(screen.getByRole('button', { name: '停止扫描 /Volumes/Backup' }));
    expect(update).toHaveBeenLastCalledWith({ remove: paths[1] });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    await user.type(screen.getByTestId('add-app-search-input'), 'ssd');
    await user.click(screen.getByTestId('installed-app-result-editor'));
    expect(launch).toHaveBeenCalledWith({ workspaceId: 'ws-1', installedAppId: 'editor' });
    unmount();
  });

  it.each([
    { platform: 'MacIntel', label: '手动添加 .app', extensions: ['app'] },
    { platform: 'Win32', label: '手动添加 exe / lnk', extensions: ['exe', 'lnk'] },
  ])('$platform 手动添加按钮和文件筛选使用同一格式', async ({ platform, label, extensions }) => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
    vi.mocked(open).mockReset().mockResolvedValue(null);
    render(
      <AddAppDialog
        open
        query=""
        apps={[]}
        onOpenChange={vi.fn()}
        onQueryChange={vi.fn()}
        onSelect={vi.fn()}
        onRefresh={vi.fn()}
        onAddManual={appApi.pickManualAppPath}
      />,
    );

    await userEvent.setup().click(screen.getByRole('button', { name: label }));
    expect(open).toHaveBeenCalledWith({
      multiple: false,
      filters: [{ name: expect.any(String), extensions }],
    });
  });

  it('按名称过滤软件列表', () => {
    const filtered = filterInstalledApps(installedApps, 'code');
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.name).toBe('VS Code');
  });

  it('搜索框只显示匹配项', async () => {
    const user = userEvent.setup();
    const onQueryChange = vi.fn();

    const { rerender } = render(
      <AddAppDialog
        open
        query=""
        apps={installedApps}
        onOpenChange={vi.fn()}
        onQueryChange={onQueryChange}
        onSelect={vi.fn()}
        onRefresh={vi.fn()}
        onAddManual={vi.fn()}
      />,
    );

    expect(screen.getByTestId('installed-app-result-chrome')).toBeInTheDocument();
    expect(screen.getByTestId('installed-app-result-code')).toBeInTheDocument();

    await user.type(screen.getByTestId('add-app-search-input'), 'chrome');
    expect(onQueryChange).toHaveBeenCalled();

    rerender(
      <AddAppDialog
        open
        query="chrome"
        apps={installedApps}
        onOpenChange={vi.fn()}
        onQueryChange={onQueryChange}
        onSelect={vi.fn()}
        onRefresh={vi.fn()}
        onAddManual={vi.fn()}
      />,
    );

    expect(screen.getByTestId('installed-app-result-chrome')).toBeInTheDocument();
    expect(screen.queryByTestId('installed-app-result-code')).not.toBeInTheDocument();
    expect(screen.queryByTestId('installed-app-result-notes')).not.toBeInTheDocument();
  });

  it('已加入显示“已在当前工作区”', () => {
    render(
      <AppSearchResults apps={installedApps} query="" launchingAppIds={[]} onSelect={vi.fn()} />,
    );

    expect(screen.getByTestId('installed-app-action-chrome')).toHaveTextContent('已在当前工作区');
    expect(screen.getByTestId('installed-app-action-code')).toHaveTextContent('添加并打开');
  });
});
