import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { WorkspaceShell } from '@/app/workspace-shell';
import { appApi } from '@/features/api/app-api';
import { windowApi } from '@/features/api/window-api';
import { canvasApi } from '@/features/api/canvas-api';
import { workspaceApi } from '@/features/api/workspace-api';
import { AppApiError } from '@/features/api/tauri-client';
import { WINDOW_CLOSED_HINT } from '@/features/apps/components/workspace-app-card';
import { useWorkspaceAppStore } from '@/features/apps/store/workspace-app-store';
import { useCanvasStore } from '@/features/canvas/store/canvas-store';
import { useWorkspaceStore } from '@/features/workspaces/store/workspace-store';
import { mockCanvas, mockCanvasNode, mockWorkspace, mockWorkspaceApp, mockWorkspaceAppWindow } from '@/test/fixtures';

vi.mock('@/features/api/workspace-api', () => ({
  workspaceApi: {
    listWorkspaces: vi.fn(),
    createWorkspace: vi.fn(),
    renameWorkspace: vi.fn(),
    deleteWorkspace: vi.fn(),
    setActiveWorkspace: vi.fn(),
  },
}));

vi.mock('@/features/api/window-api', () => ({
  windowApi: { focusNativeWindow: vi.fn(), listWorkspaceAppWindows: vi.fn() },
}));

vi.mock('@/features/api/canvas-api', () => ({
  canvasApi: {
    getCanvas: vi.fn(),
    saveCanvas: vi.fn(),
    upsertCanvasNode: vi.fn(),
    deleteCanvasNode: vi.fn(),
    saveCanvasAsset: vi.fn(),
    readCanvasAsset: vi.fn(),
  },
}));

vi.mock('@/features/api/app-api', () => ({
  appApi: {
    listWorkspaceApps: vi.fn(),
    listInstalledApps: vi.fn(),
    searchInstalledApps: vi.fn(),
    refreshInstalledApps: vi.fn(),
    addManualApp: vi.fn(),
    launchWorkspaceApp: vi.fn(),
    focusWorkspaceApp: vi.fn(),
    removeWorkspaceApp: vi.fn(),
    setWorkspaceAppEmbed: vi.fn(),
    embedWorkspaceAppWindow: vi.fn(),
    releaseEmbeddedWindow: vi.fn(),
    pickManualAppPath: vi.fn(),
  },
}));

describe('窗口关闭提示与重开', () => {
  beforeEach(() => {
    useWorkspaceStore.getState().reset();
    useWorkspaceAppStore.getState().reset();
    useCanvasStore.getState().reset();
    vi.mocked(workspaceApi.listWorkspaces).mockResolvedValue([mockWorkspace()]);
    vi.mocked(appApi.listWorkspaceApps).mockResolvedValue([mockWorkspaceApp({ status: 'running' })]);
    vi.mocked(appApi.listInstalledApps).mockResolvedValue([]);
    vi.mocked(canvasApi.getCanvas).mockResolvedValue(mockCanvas({ workspaceId: 'ws-1' }));
    vi.mocked(appApi.focusWorkspaceApp).mockReset();
    vi.mocked(appApi.launchWorkspaceApp).mockReset();
  });

  it('关闭和重开后刷新展开的窗口列表，忽略旧查询', async () => {
    const app = mockWorkspaceApp({ status: 'running' });
    const reopened = mockWorkspaceAppWindow({ id: 'new-window' });
    const store = useWorkspaceAppStore.getState;
    useWorkspaceAppStore.setState({
      currentWorkspaceId: app.workspaceId,
      workspaceAppsReadyForWorkspaceId: app.workspaceId,
      workspaceApps: [app],
    });
    let resolveOld!: (rows: typeof reopened[]) => void;
    vi.mocked(windowApi.listWorkspaceAppWindows)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([reopened]);
    const first = store().toggleWorkspaceAppWindows(app.id);
    vi.mocked(appApi.focusWorkspaceApp).mockRejectedValueOnce(new AppApiError('WindowClosed', 'gone'));
    await store().focusWorkspaceApp(app.id);
    expect(store().windowsByWorkspaceAppId[app.id]).toEqual([]);
    vi.mocked(appApi.launchWorkspaceApp).mockResolvedValueOnce(app);
    await store().reopenWorkspaceApp(app);
    resolveOld([mockWorkspaceAppWindow()]);
    await first;
    expect(store().windowsByWorkspaceAppId[app.id]).toEqual([reopened]);
  });

  it('保留聚焦失败的窗口，提示权限并允许重试', async () => {
    const running = mockWorkspaceApp({ status: 'running' });
    useWorkspaceAppStore.setState({ currentWorkspaceId: running.workspaceId, workspaceApps: [running] });
    vi.mocked(appApi.focusWorkspaceApp)
      .mockRejectedValueOnce(new AppApiError('FocusDenied', 'permission', 'accessibilityRequired'))
      .mockRejectedValueOnce(new AppApiError('Internal', 'desktop query failed'))
      .mockResolvedValueOnce(running);
    const store = useWorkspaceAppStore.getState;
    await store().activateWorkspaceApp(running);
    expect(store().appError?.message).toContain('辅助功能');
    await store().activateWorkspaceApp(store().workspaceApps[0]);
    expect(store().workspaceApps[0].status).toBe('running');
    await store().activateWorkspaceApp(store().workspaceApps[0]);
    expect(store().appError).toBeNull();
    expect(appApi.focusWorkspaceApp).toHaveBeenCalledTimes(3);
    expect(appApi.launchWorkspaceApp).not.toHaveBeenCalled();
  });

  it('点击运行中的窗口时成功聚焦，不显示关闭弹窗', async () => {
    const user = userEvent.setup();
    vi.mocked(appApi.focusWorkspaceApp).mockResolvedValue(mockWorkspaceApp({ status: 'running' }));
    render(<WorkspaceShell />);
    await user.click(await screen.findByTestId('current-workspace-title'));
    await user.click(screen.getByRole('button', { name: '管理关联资源' }));
    await user.click(await screen.findByTestId('workspace-app-activate-button'));
    await waitFor(() => expect(appApi.focusWorkspaceApp).toHaveBeenCalledWith({ workspaceAppId: 'wa-1' }));
    expect(screen.queryByTestId('window-closed-dialog')).not.toBeInTheDocument();
  });

  it('focus 返回 WindowClosed 时出现关闭提示和重开，且不重载冲掉状态', async () => {
    const user = userEvent.setup();
    vi.mocked(appApi.focusWorkspaceApp).mockRejectedValue(new AppApiError('WindowClosed', 'gone'));

    render(<WorkspaceShell />);
    await user.click(await screen.findByTestId('current-workspace-title'));
    await user.click(screen.getByRole('button', { name: '管理关联资源' }));
    await screen.findByTestId('workspace-app-card');
    const listCallsAfterLoad = vi.mocked(appApi.listWorkspaceApps).mock.calls.length;

    await user.click(screen.getByTestId('workspace-app-activate-button'));

    expect(await screen.findByTestId('window-closed-dialog')).toHaveTextContent(WINDOW_CLOSED_HINT);
    expect(screen.getByTestId('window-closed-hint')).toHaveTextContent(WINDOW_CLOSED_HINT);
    expect(screen.getByTestId('workspace-app-reopen-button-wa-1')).toBeInTheDocument();
    expect(screen.getByTestId('workspace-app-card')).toHaveAttribute('data-app-status', 'closed');
    act(() => {
      useCanvasStore.getState().upsertSceneElements([{ id: 'drawing-1', type: 'text', x: 4, y: 4, text: '保留' }]);
      useCanvasStore.getState().setSelectedElementIds(['drawing-1']);
    });
    fireEvent.keyDown(screen.getByTestId('window-closed-dialog'), { key: 'Delete' });
    fireEvent.keyDown(screen.getByTestId('window-closed-dialog'), { key: 'ArrowRight' });
    expect(useCanvasStore.getState().scene.elements).toEqual([
      expect.objectContaining({ id: 'drawing-1', x: 4, y: 4 }),
    ]);
    await user.click(screen.getByRole('button', { name: '知道了' }));
    expect(screen.queryByTestId('window-closed-dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('workspace-app-reopen-button-wa-1')).toHaveFocus();
    expect(screen.getByTestId('workspace-app-reopen-button-wa-1')).toBeInTheDocument();
    expect(vi.mocked(appApi.listWorkspaceApps).mock.calls.length).toBe(listCallsAfterLoad);
    vi.mocked(appApi.launchWorkspaceApp).mockResolvedValue(mockWorkspaceApp({ status: 'running' }));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(appApi.launchWorkspaceApp).toHaveBeenCalled());
  });

  it('弹窗内的删除键不会删除仍选中的便签卡', async () => {
    const note = mockCanvasNode({ id: 'note-1', nodeType: 'sticky' });
    vi.mocked(canvasApi.getCanvas).mockResolvedValue(mockCanvas({ workspaceId: 'ws-1', nodes: [note] }));
    vi.mocked(appApi.focusWorkspaceApp).mockRejectedValue(new AppApiError('WindowClosed', 'gone'));
    const user = userEvent.setup();
    render(<WorkspaceShell />);
    await user.click(await screen.findByTestId('current-workspace-title'));
    await user.click(screen.getByRole('button', { name: '管理关联资源' }));
    const flowNode = await screen.findByTestId('rf__node-note-1');
    fireEvent.click(flowNode);
    expect(flowNode).toHaveClass('selected');
    await user.click(screen.getByTestId('workspace-app-activate-button'));
    const dialog = await screen.findByTestId('window-closed-dialog');
    expect(dialog).toHaveClass('nokey');
    expect(flowNode).toHaveClass('selected');
    screen.getByRole('button', { name: '知道了' }).focus();
    await user.keyboard('{Delete}{Backspace}');
    await waitFor(() => expect(flowNode).toHaveClass('selected'));
    expect(useCanvasStore.getState().nodes).toContainEqual(expect.objectContaining({ id: 'note-1' }));
    expect(canvasApi.deleteCanvasNode).not.toHaveBeenCalled();
  });

  it('画布卡片触发关闭弹窗时不跳到已打开的资源面板', async () => {
    const user = userEvent.setup();
    vi.mocked(appApi.focusWorkspaceApp).mockRejectedValue(new AppApiError('WindowClosed', 'gone'));
    render(<WorkspaceShell />);
    await user.click(await screen.findByTestId('current-workspace-title'));
    await user.click(screen.getByRole('button', { name: '管理关联资源' }));
    const canvasButton = (await screen.findByTestId('canvas-resource-card')).querySelector('button')!;
    fireEvent.click(canvasButton);
    expect(await screen.findByTestId('window-closed-dialog')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '知道了' }));
    expect(canvasButton).toHaveFocus();
    expect(screen.getByTestId('workspace-app-reopen-button-wa-1')).not.toHaveFocus();
    vi.mocked(appApi.launchWorkspaceApp).mockResolvedValue(mockWorkspaceApp({ status: 'running' }));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(appApi.launchWorkspaceApp).toHaveBeenCalled());
  });

  it('另一应用的标签发现窗口关闭时，不把焦点给上次点击的资源卡', async () => {
    const platform = navigator.platform;
    Object.defineProperty(navigator, 'platform', { configurable: true, value: 'Linux' });
    try {
      const user = userEvent.setup();
      vi.mocked(appApi.listWorkspaceApps).mockResolvedValue([
        mockWorkspaceApp({ id: 'wa-1', status: 'closed' }),
        mockWorkspaceApp({ id: 'wa-2', installedAppId: 'app-other', name: 'Other' }),
      ]);
      vi.mocked(windowApi.listWorkspaceAppWindows).mockResolvedValue([]);
      vi.mocked(appApi.focusWorkspaceApp).mockRejectedValue(new AppApiError('WindowClosed', 'gone'));
      render(<WorkspaceShell />);
      await user.click(await screen.findByTestId('current-workspace-title'));
      await user.click(screen.getByRole('button', { name: '管理关联资源' }));
      await user.click((await screen.findAllByTestId('workspace-app-windows-toggle'))[0]);
      await user.click(screen.getByTestId('workspace-app-tab-wa-2'));
      expect(await screen.findByTestId('window-closed-dialog')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: '知道了' }));
      expect(screen.getByTestId('workspace-app-reopen-button-wa-2')).toHaveFocus();
      expect(screen.getByTestId('workspace-app-reopen-button-wa-1')).not.toHaveFocus();
      vi.mocked(appApi.launchWorkspaceApp).mockResolvedValue(mockWorkspaceApp({ id: 'wa-2', installedAppId: 'app-other' }));
      await user.keyboard('{Enter}');
      await waitFor(() => expect(appApi.launchWorkspaceApp).toHaveBeenCalledWith(
        expect.objectContaining({ installedAppId: 'app-other' }),
      ));
    } finally {
      Object.defineProperty(navigator, 'platform', { configurable: true, value: platform });
    }
  });

  it('窗口列表项移除后，弹窗关闭时焦点回到同应用的列表按钮', async () => {
    const user = userEvent.setup();
    const old = mockWorkspaceAppWindow({ id: 'nw-closed', status: 'running', title: 'Old' });
    const sibling = mockWorkspaceAppWindow({ id: 'nw-other', status: 'running', title: 'Other' });
    vi.mocked(windowApi.listWorkspaceAppWindows)
      .mockResolvedValueOnce([old, sibling])
      .mockResolvedValue([sibling]);
    vi.mocked(windowApi.focusNativeWindow).mockRejectedValue(new AppApiError('WindowClosed', 'gone'));
    render(<WorkspaceShell />);
    await user.click(await screen.findByTestId('current-workspace-title'));
    await user.click(screen.getByRole('button', { name: '管理关联资源' }));
    await user.click(await screen.findByTestId('workspace-app-windows-toggle'));
    await user.click((await screen.findAllByTestId('workspace-app-window-item'))[0]);
    expect(await screen.findByTestId('window-closed-dialog')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByTestId('workspace-app-window-item')).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: '知道了' }));
    expect(screen.getByTestId('workspace-app-windows-toggle')).toHaveFocus();
  });

  it('选中的窗口失效但仍有其他窗口时提供切换提示', async () => {
    vi.mocked(windowApi.focusNativeWindow).mockRejectedValue(new AppApiError('WindowClosed', 'gone'));
    vi.mocked(windowApi.listWorkspaceAppWindows).mockResolvedValue([
      mockWorkspaceAppWindow({ id: 'nw-other', status: 'running' }),
    ]);
    render(<WorkspaceShell />);
    await screen.findByTestId('current-workspace-title');
    await act(async () => {
      await useWorkspaceAppStore.getState().focusNativeWindow('nw-closed', 'wa-1');
    });
    expect(screen.getByTestId('window-closed-dialog')).toHaveTextContent('所选窗口已关闭，可以切换到其他窗口。');
  });

  it('启动失败发生在资源成功加载之后，画布仍显示已关联的失败卡片', async () => {
    vi.mocked(appApi.listWorkspaceApps).mockResolvedValue([]);
    let rejectLaunch!: (error: Error) => void;
    vi.mocked(appApi.launchWorkspaceApp).mockReturnValue(new Promise((_resolve, reject) => {
      rejectLaunch = reject;
    }));
    render(<WorkspaceShell />);
    await screen.findByTestId('current-workspace-title');
    await waitFor(() => expect(useWorkspaceAppStore.getState().currentWorkspaceId).toBe('ws-1'));
    let launch!: Promise<unknown>;
    act(() => { launch = useWorkspaceAppStore.getState().addAndLaunchApp('ws-1', 'app-chrome'); });
    vi.mocked(appApi.listWorkspaceApps).mockResolvedValue([mockWorkspaceApp({ status: 'launchFailed' })]);
    await act(async () => useWorkspaceAppStore.getState().loadWorkspaceApps('ws-1'));
    await act(async () => {
      rejectLaunch(new AppApiError('LaunchFailed', 'not started'));
      await launch;
    });
    expect(useWorkspaceAppStore.getState().appError).not.toBeNull();
    expect(await screen.findByTestId('canvas-resource-card')).toHaveAttribute('data-app-status', 'launchFailed');
    expect(screen.getByRole('button', { name: /重新打开.*Chrome/ })).toBeVisible();
  });

  it('重开走 launch 且不会长出第二张卡', async () => {
    const user = userEvent.setup();
    const closed = mockWorkspaceApp({ status: 'closed', errorMessage: WINDOW_CLOSED_HINT });
    const reopened = mockWorkspaceApp({ status: 'running', windowTitle: 'Chrome' });
    vi.mocked(appApi.listWorkspaceApps).mockResolvedValue([closed]);
    vi.mocked(appApi.launchWorkspaceApp).mockResolvedValue(reopened);

    render(<WorkspaceShell />);
    await user.click(await screen.findByTestId('current-workspace-title'));
    await user.click(screen.getByRole('button', { name: '管理关联资源' }));
    await screen.findByTestId('workspace-app-reopen-button-wa-1');
    await user.click(screen.getByTestId('workspace-app-reopen-button-wa-1'));

    await waitFor(() => {
      expect(appApi.launchWorkspaceApp).toHaveBeenCalledWith({
        workspaceId: 'ws-1',
        installedAppId: 'app-chrome',
      });
    });
    expect(screen.getAllByTestId('workspace-app-card')).toHaveLength(1);
    expect(screen.getByTestId('workspace-app-card')).toHaveAttribute('data-app-status', 'running');
  });
});
