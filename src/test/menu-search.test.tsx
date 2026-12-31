import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appApi } from '@/features/api/app-api';
import { workspaceApi } from '@/features/api/workspace-api';
import { MenuSearch } from '@/features/menu-search/menu-search';
import { useMenuSearch } from '@/features/menu-search/use-menu-search';
import { mockWorkspace, mockWorkspaceApp } from '@/test/fixtures';

const { emit, hide, listen } = vi.hoisted(() => ({
  emit: vi.fn(),
  hide: vi.fn(),
  listen: vi.fn(),
}));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ hide }) }));
vi.mock('@tauri-apps/api/event', () => ({ emit, listen }));

const invoke = vi.fn();
const writing = mockWorkspace();
const design = mockWorkspace({ id: 'ws-2', name: 'Design', isActive: false });
const browser = mockWorkspaceApp({ alias: 'Research', note: 'References' });
const editor = mockWorkspaceApp({
  id: 'wa-2', name: 'Code', workspaceId: design.id, installedAppId: 'code', status: 'closed',
});

beforeEach(() => {
  emit.mockResolvedValue(undefined);
  hide.mockResolvedValue(undefined);
  window.__TAURI_INVOKE_MOCK__ = invoke;
  vi.spyOn(workspaceApi, 'listWorkspaces').mockResolvedValue([writing, design]);
  vi.spyOn(appApi, 'listWorkspaceApps').mockImplementation(async ({ workspaceId }) =>
    workspaceId === writing.id ? [browser] : [editor],
  );
});

afterEach(() => {
  delete window.__TAURI_INVOKE_MOCK__;
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('macOS menu search', () => {
  it('skips registration on other platforms', () => {
    vi.stubGlobal('isTauri', true);
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    renderHook(() => useMenuSearch(true, vi.fn()));
    expect(listen).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('waits for the shell and the main window listener before enabling the tray', async () => {
    vi.stubGlobal('isTauri', true);
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    const select = vi.fn().mockResolvedValue(undefined);
    const cleanup = vi.fn();
    let registered!: () => void;
    listen.mockReturnValueOnce(new Promise((resolve) => { registered = () => resolve(cleanup); }));
    const { rerender, unmount } = renderHook((ready) => useMenuSearch(ready, select), {
      initialProps: false,
    });
    expect(listen).not.toHaveBeenCalled();
    rerender(true);
    await waitFor(() => expect(listen).toHaveBeenCalledWith(
      'menu-search:workspace', expect.any(Function), { target: 'main' },
    ));
    expect(invoke).not.toHaveBeenCalled();
    registered();
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('enable_menu_search', undefined));
    listen.mock.calls[0][1]({ payload: design.id });
    expect(select).toHaveBeenCalledWith(design.id);
    unmount();
    expect(cleanup).toHaveBeenCalledOnce();
  });

  it('dismisses search without requesting the main window on first open or reopen', async () => {
    const user = userEvent.setup();
    render(<MenuSearch />);
    await screen.findByRole('option', { name: /Design.*打开工作区/ });
    await user.keyboard('Design{Escape}');
    expect(hide).toHaveBeenCalledOnce();

    fireEvent.focus(window);
    await screen.findByRole('option', { name: /Research/ });
    expect(screen.getByRole('combobox')).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(hide).toHaveBeenCalledTimes(2);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('focuses the input, navigates by arrows and sends the selected workspace to the shell', async () => {
    const user = userEvent.setup();
    render(<MenuSearch />);
    const input = screen.getByRole('combobox');
    expect(input).toHaveFocus();
    await screen.findByRole('option', { name: /Design.*打开工作区/ });
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}');
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent(design.name);
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(invoke).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(invoke).toHaveBeenCalledWith('show_main_workspace', { workspaceId: design.id });
    expect(hide).toHaveBeenCalledOnce();
  });

  it('keeps Close next in the tab order and dismisses without opening the main window', async () => {
    const user = userEvent.setup();
    render(<MenuSearch />);
    await screen.findByRole('option', { name: /Research/ });
    await user.tab();
    expect(screen.getByRole('button', { name: '关闭搜索' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(hide).toHaveBeenCalledOnce();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('matches workspace names and app notes, then focuses a running app', async () => {
    const user = userEvent.setup();
    render(<MenuSearch />);
    const input = screen.getByRole('combobox');
    await user.type(input, ' desIGN ');
    expect(screen.getByRole('option')).toHaveTextContent(design.name);
    await user.clear(input);
    await user.type(input, 'refereNCES');
    expect(screen.getByRole('option')).toHaveTextContent('Research');
    await user.keyboard('{Enter}');
    expect(invoke).toHaveBeenCalledWith('focus_workspace_app', { workspaceAppId: browser.id });
    expect(emit).toHaveBeenCalledWith('workspace-windows-changed', {
      workspaceId: writing.id, workspaceAppId: browser.id,
    });
    expect(hide).toHaveBeenCalledOnce();
  });

  it('launches a closed entry in its own workspace and reports failures without dismissing', async () => {
    invoke.mockRejectedValueOnce({ code: 'InstalledAppUnavailable', message: 'Unavailable' });
    const user = userEvent.setup();
    render(<MenuSearch />);
    await user.click(await screen.findByRole('option', { name: /Code.*Design/ }));
    expect(invoke).toHaveBeenCalledWith('launch_workspace_app', {
      workspaceId: design.id, installedAppId: editor.installedAppId,
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('该软件当前不可用');
    expect(hide).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(hide).toHaveBeenCalledOnce();
  });

  it('reopens a stale running entry only when its window has closed', async () => {
    invoke.mockRejectedValueOnce({ code: 'WindowClosed', message: 'Closed' });
    render(<MenuSearch />);
    await userEvent.click(await screen.findByRole('option', { name: /Research/ }));
    expect(invoke).toHaveBeenNthCalledWith(1, 'focus_workspace_app', { workspaceAppId: browser.id });
    expect(invoke).toHaveBeenNthCalledWith(2, 'launch_workspace_app', {
      workspaceId: writing.id, installedAppId: browser.installedAppId,
    });
  });

  it('keeps the reopened search focused when a previous action completes late', async () => {
    let finish!: () => void;
    invoke.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
    const user = userEvent.setup();
    render(<MenuSearch />);
    await user.keyboard('Code{Enter}{Enter}');
    expect(invoke).toHaveBeenCalledOnce();
    fireEvent.focus(window);
    await screen.findByRole('option', { name: /Research/ });
    await act(async () => finish());
    expect(hide).not.toHaveBeenCalled();
    expect(screen.getByRole('combobox')).toHaveValue('');
    expect(screen.getByRole('combobox')).toHaveFocus();
  });

  it('keeps partial results available, retries failed loads and ignores outdated responses', async () => {
    let finish!: (workspaces: typeof writing[]) => void;
    vi.mocked(workspaceApi.listWorkspaces)
      .mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }))
      .mockRejectedValueOnce(new Error('offline'));
    vi.mocked(appApi.listWorkspaceApps).mockRejectedValueOnce(new Error('missing'));
    render(<MenuSearch />);
    fireEvent.focus(window);
    expect(await screen.findByRole('alert')).toHaveTextContent('无法加载工作区');
    await userEvent.click(screen.getByText('重新加载'));
    expect(await screen.findByRole('alert')).toHaveTextContent('部分软件未能加载');
    await act(async () => finish([]));
    expect(screen.getByRole('option', { name: /Code/ })).toBeVisible();
    expect(screen.getByRole('combobox')).toHaveFocus();
  });

  it('ignores Enter for an empty match and still opens the main window', async () => {
    const user = userEvent.setup();
    render(<MenuSearch />);
    await user.keyboard('none{Enter}');
    expect(screen.getByText('没有匹配的工作区或软件')).toBeVisible();
    expect(invoke).not.toHaveBeenCalled();
    await user.click(screen.getByText('打开主窗口'));
    expect(invoke).toHaveBeenCalledWith('show_main_workspace', { workspaceId: null });
  });
});
