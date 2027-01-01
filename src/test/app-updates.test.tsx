import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DownloadEvent } from '@tauri-apps/plugin-updater';

import { beginExit, cancelExit, isExiting } from '@/app/exit';
import { SettingsDialog } from '@/features/settings/components/settings-dialog';
import { AppUpdates } from '@/features/updates/app-updates';
import {
  checkForUpdates, dismissUpdate, installUpdate, reviewUpdate, useUpdate,
} from '@/features/updates/update-store';

const { check, relaunch, flush, currentWindow } = vi.hoisted(() => ({
  check: vi.fn(), relaunch: vi.fn(), flush: vi.fn(), currentWindow: vi.fn(),
}));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: currentWindow }));
vi.mock('@tauri-apps/plugin-updater', () => ({ check }));
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch }));
vi.mock('@/features/canvas/store/canvas-store', () => ({ flushCanvasBeforeClose: flush }));

function mockUpdate() {
  return {
    version: '1.2.0',
    currentVersion: '1.1.0',
    download: vi.fn().mockResolvedValue(undefined),
    install: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  };
}

beforeEach(() => {
  vi.stubEnv('PROD', true);
  vi.stubGlobal('isTauri', true);
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
  currentWindow.mockReturnValue({ label: 'main' });
  flush.mockResolvedValue(true);
  check.mockResolvedValue(null);
  relaunch.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  cancelExit();
  useUpdate.setState({ phase: 'idle' }, true);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe('macOS app updates', () => {
  it.each([
    ['MacIntel', 'menu-search', true, true],
    ['Win32', 'main', true, true],
    ['MacIntel', 'main', false, true],
    ['MacIntel', 'main', true, false],
  ] as const)('guards platform %s, window %s, Tauri %s, production %s', async (platform, label, native, prod) => {
    vi.useFakeTimers();
    vi.stubEnv('PROD', prod);
    vi.stubGlobal('isTauri', native);
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
    currentWindow.mockReturnValue({ label });
    render(<AppUpdates settingsOpen={false} />);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(check).not.toHaveBeenCalled();
  });

  it('checks once on startup, serializes checks and releases deferred or stale results', async () => {
    vi.useFakeTimers();
    const update = mockUpdate();
    check.mockResolvedValueOnce(update);
    const { unmount } = render(<StrictMode><AppUpdates settingsOpen={false} /></StrictMode>);
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(check).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByText('稍后'));
    expect(update.close).toHaveBeenCalledOnce();
    expect(update.download).not.toHaveBeenCalled();
    let resolveCheck!: (result: typeof update) => void;
    check.mockReturnValueOnce(new Promise(resolve => { resolveCheck = resolve; }));
    await act(() => vi.advanceTimersByTimeAsync(4 * 60 * 60 * 1000));
    await checkForUpdates();
    expect(check).toHaveBeenCalledTimes(2);
    unmount();
    resolveCheck(update);
    await vi.advanceTimersByTimeAsync(4 * 60 * 60 * 1000);
    expect(update.close).toHaveBeenCalledTimes(2);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('checks from settings without submitting the shortcut or losing a pending change', async () => {
    const submit = vi.fn();
    const update = mockUpdate();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    check.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(null).mockResolvedValueOnce(update);
    render(<>
      <SettingsDialog open onOpenChange={vi.fn()} onSubmit={submit} />
      <AppUpdates settingsOpen />
    </>);
    fireEvent.click(screen.getByText('检查更新'));
    await screen.findByText('无法检查更新，请检查网络连接后重试。');
    fireEvent.click(screen.getByText('检查更新'));
    await screen.findByText('已是最新版本。');
    const shortcut = screen.getByTestId('settings-shortcut-input');
    fireEvent.change(shortcut, { target: { value: 'Alt+KeyK' } });
    fireEvent.click(screen.getByText('检查更新'));
    expect(await screen.findByText('查看更新')).toBeDisabled();
    fireEvent.change(shortcut, { target: { value: 'Control+KeyO' } });
    fireEvent.click(screen.getByText('查看更新'));
    expect(screen.getByText('更新并重启')).toBeEnabled();
    fireEvent.click(screen.getByText('稍后'));
    expect(update.download).not.toHaveBeenCalled();
    expect(update.close).toHaveBeenCalledOnce();
    expect(submit).not.toHaveBeenCalled();
  });

  it('waits for signature verification and a final save before installation and restart', async () => {
    const update = mockUpdate();
    let verify!: () => void;
    let report!: (event: DownloadEvent) => void;
    update.download.mockImplementation((onEvent) => {
      report = onEvent;
      return new Promise(resolve => { verify = () => resolve(undefined); });
    });
    check.mockResolvedValue(update);
    render(<AppUpdates settingsOpen={false} />);
    await act(checkForUpdates);
    fireEvent.click(screen.getByText('查看更新'));
    expect(update.download).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('更新并重启'));
    await waitFor(() => expect(update.download).toHaveBeenCalledOnce());
    expect(beginExit()).toBe(false);
    await installUpdate();
    expect(update.download).toHaveBeenCalledOnce();
    act(() => {
      report({ event: 'Started', data: { contentLength: 200 } });
      report({ event: 'Progress', data: { chunkLength: 100 } });
    });
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '50');
    act(() => report({ event: 'Finished' }));
    expect(screen.getByText('正在验证签名…')).toBeInTheDocument();
    expect(update.install).not.toHaveBeenCalled();
    await act(async () => verify());
    expect(update.install).toHaveBeenCalledOnce();
    expect(update.close).toHaveBeenCalledOnce();
    expect(relaunch).toHaveBeenCalledOnce();
    expect(flush.mock.invocationCallOrder[0]).toBeLessThan(update.download.mock.invocationCallOrder[0]);
    expect(flush.mock.invocationCallOrder[1]).toBeLessThan(update.install.mock.invocationCallOrder[0]);
    expect(flush.mock.invocationCallOrder[2]).toBeLessThan(relaunch.mock.invocationCallOrder[0]);
  });

  it.each(['save', 'signature', 'late save', 'install', 'restart'])('handles %s failure and releases the exit lock', async stage => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const update = mockUpdate();
    check.mockResolvedValue(update);
    if (stage === 'save') flush.mockResolvedValueOnce(false);
    if (stage === 'signature') update.download.mockRejectedValueOnce(new Error('invalid signature'));
    if (stage === 'late save') flush.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    if (stage === 'install') update.install.mockRejectedValueOnce(new Error('read-only'));
    if (stage === 'restart') relaunch.mockRejectedValueOnce(new Error('restart failed'));
    await checkForUpdates();
    reviewUpdate();
    await installUpdate();
    expect(update.download).toHaveBeenCalledTimes(stage === 'save' ? 0 : 1);
    expect(update.install).toHaveBeenCalledTimes(['install', 'restart'].includes(stage) ? 1 : 0);
    expect(relaunch).toHaveBeenCalledTimes(stage === 'restart' ? 1 : 0);
    expect(update.close).toHaveBeenCalledOnce();
    expect(isExiting()).toBe(false);
    expect(useUpdate.getState().phase).toBe(stage === 'restart' ? 'restartRequired' : 'failed');
    dismissUpdate();
    if (stage === 'restart') {
      await checkForUpdates();
      expect(check).toHaveBeenCalledOnce();
    }
  });
});
