import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WorkspaceShell } from '@/app/workspace-shell';
import { appApi } from '@/features/api/app-api';
import { canvasApi } from '@/features/api/canvas-api';
import { windowApi } from '@/features/api/window-api';
import { workspaceApi } from '@/features/api/workspace-api';
import { useWorkspaceAppStore } from '@/features/apps/store/workspace-app-store';
import { useCanvasStore } from '@/features/canvas/store/canvas-store';
import { useWorkspaceStore } from '@/features/workspaces/store/workspace-store';
import { mockCanvas, mockInstalledApp, mockWorkspace, mockWorkspaceApp, mockWorkspaceAppWindow } from '@/test/fixtures';

vi.mock('@/features/api/window-api', () => ({
  windowApi: {
    listWorkspaceAppWindows: vi.fn(),
    focusNativeWindow: vi.fn(),
  },
}));

vi.mock('@/features/api/workspace-api', () => ({
  workspaceApi: {
    listWorkspaces: vi.fn(),
    createWorkspace: vi.fn(),
    renameWorkspace: vi.fn(),
    deleteWorkspace: vi.fn(),
    setActiveWorkspace: vi.fn(),
  },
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

describe('画布工作区', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.documentElement.classList.remove('light', 'dark');
  });

  beforeEach(() => {
    window.localStorage.clear();
    useWorkspaceStore.getState().reset();
    useWorkspaceAppStore.getState().reset();
    useCanvasStore.getState().reset();
    vi.mocked(workspaceApi.listWorkspaces).mockResolvedValue([mockWorkspace()]);
    vi.mocked(appApi.listWorkspaceApps).mockResolvedValue([]);
    vi.mocked(appApi.listInstalledApps).mockResolvedValue([]);
    vi.mocked(canvasApi.getCanvas).mockResolvedValue(mockCanvas({ workspaceId: 'ws-1' }));
  });

  it('最小窗口保留工作区、画布与关联资源入口，忽略旧三栏宽度', async () => {
    vi.stubGlobal('innerWidth', 860);
    vi.stubGlobal('innerHeight', 720);
    window.localStorage.setItem('workspace-hub.shell-layout', JSON.stringify({
      leftWidth: 440,
      rightWidth: 1400,
      leftCollapsed: true,
    }));
    const user = userEvent.setup();
    vi.mocked(appApi.listInstalledApps).mockResolvedValue([mockInstalledApp()]);

    render(<WorkspaceShell />);

    expect(await screen.findByRole('button', { name: '论文写作', current: true })).toBeVisible();
    expect(await screen.findByTestId('whiteboard-panel')).toBeVisible();
    expect(screen.getByTestId('workspace-surface')).toContainElement(screen.getByTestId('whiteboard-panel'));
    expect(screen.queryByTestId('left-panel-resize-handle')).not.toBeInTheDocument();
    expect(screen.queryByTestId('right-panel-resize-handle')).not.toBeInTheDocument();
    expect(screen.queryByTestId('workspace-overview')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('add-app-button'));
    expect(await screen.findByTestId('add-app-dialog')).toBeVisible();
    expect(appApi.listInstalledApps).toHaveBeenCalledWith({ workspaceId: 'ws-1' });
    expect(screen.getByText('Chrome')).toBeVisible();
  });

  it('侧栏切换工作区，并在标题菜单中管理当前工作区', async () => {
    const user = userEvent.setup();
    const second = mockWorkspace({ id: 'ws-2', name: '阅读', isActive: false });
    vi.mocked(workspaceApi.listWorkspaces).mockResolvedValue([mockWorkspace(), second]);
    vi.mocked(workspaceApi.setActiveWorkspace).mockResolvedValueOnce({ ...second, isActive: true });
    vi.mocked(canvasApi.getCanvas).mockImplementation(async ({ workspaceId }) => mockCanvas({ workspaceId }));

    render(<WorkspaceShell />);
    await user.click(await screen.findByRole('button', { name: '阅读' }));

    expect(await screen.findByRole('button', { name: '阅读', current: true })).toBeVisible();
    expect(screen.getByTestId('current-workspace-title')).toHaveTextContent('阅读');
    expect(canvasApi.getCanvas).toHaveBeenCalledWith({ workspaceId: second.id });
    expect(appApi.listWorkspaceApps).toHaveBeenCalledWith({ workspaceId: second.id });

    const trigger = screen.getByTestId('workspace-item-menu-ws-2');
    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('workspace-delete-ws-2')).toBeVisible();
    await user.keyboard('{Escape}');
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await user.click(trigger);
    await user.click(screen.getByTestId('workspace-rename-ws-2'));
    expect(screen.getByTestId('rename-workspace-name-input')).toHaveValue('阅读');
  });

  it('macOS 可筛选资源和切换窗口，切换主题时保留画布', async () => {
    const user = userEvent.setup();
    vi.spyOn(window.navigator, 'platform', 'get').mockReturnValue('MacIntel');
    vi.mocked(appApi.listWorkspaceApps).mockResolvedValue([mockWorkspaceApp()]);
    vi.mocked(windowApi.listWorkspaceAppWindows).mockResolvedValue([mockWorkspaceAppWindow()]);
    vi.mocked(windowApi.focusNativeWindow).mockResolvedValue(mockWorkspaceApp());

    render(<WorkspaceShell />);
    const panel = await screen.findByTestId('whiteboard-panel');
    expect(screen.queryByTestId('workspace-app-card-grid')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('current-workspace-title'));
    await user.click(screen.getByRole('button', { name: '管理关联资源' }));
    expect(screen.queryByTestId('workspace-app-tab-preview-wa-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('workspace-app-windows-toggle')).toBeVisible();
    const query = screen.getByRole('searchbox', { name: '筛选关联资源' });
    await user.type(query, '不存在的应用');
    expect(screen.getByText('没有匹配的资源')).toBeVisible();
    await user.clear(query);
    expect(screen.getByTestId('workspace-app-card')).toHaveTextContent('Chrome');
    await user.click(screen.getByTestId('workspace-app-windows-toggle'));
    await user.click(await screen.findByTestId('workspace-app-window-item'));
    expect(windowApi.focusNativeWindow).toHaveBeenCalledWith({ windowId: 'nw-1' });
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('workspace-app-card-grid')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '切换为深色模式' }));
    expect(document.documentElement).toHaveClass('dark');
    await user.click(screen.getByRole('button', { name: '切换为浅色模式' }));
    expect(document.documentElement).not.toHaveClass('dark');
    expect(screen.getByTestId('whiteboard-panel')).toBe(panel);
  });
});
