import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appApi } from '@/features/api/app-api';
import { currentEmbedPreviewSeq, useWorkspaceAppStore } from '@/features/apps/store/workspace-app-store';
import { EmbedPreviewHost } from '@/features/windows/components/embed-preview-host';
import { mockWorkspaceApp } from '@/test/fixtures';

const initialBounds = { x: 0, y: 0, width: 400, height: 300 };

describe('预览宿主尺寸同步', () => {
  let resize: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    });
    vi.spyOn(appApi, 'embedWorkspaceAppWindow').mockImplementation(async ({ workspaceAppId }) => ({
      workspaceApp: mockWorkspaceApp({ id: workspaceAppId }),
      embedded: true,
      fallbackFocused: false,
      reason: null,
    }));
    vi.spyOn(appApi, 'releaseEmbeddedWindow').mockResolvedValue({ released: true });
    useWorkspaceAppStore.setState({ currentWorkspaceId: 'ws-1', embeddedWorkspaceAppId: 'wa-1' });

    render(<EmbedPreviewHost active onExit={vi.fn()} />);
    const surface = screen.getByTestId('embed-preview-host-surface');
    vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 640, 480));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    useWorkspaceAppStore.getState().reset();
  });

  it.each([
    ['A → B', ['wa-2']],
    ['A → B → A', ['wa-2', 'wa-1']],
  ] as const)('%s 后丢弃旧的尺寸更新，只同步当前预览', async (_, targets) => {
    resize();
    for (const id of targets) {
      await useWorkspaceAppStore.getState().embedWorkspaceAppWindow(id, initialBounds);
    }
    vi.mocked(appApi.embedWorkspaceAppWindow).mockClear();

    await vi.runOnlyPendingTimersAsync();
    expect(appApi.embedWorkspaceAppWindow).not.toHaveBeenCalled();

    resize();
    resize();
    await vi.runOnlyPendingTimersAsync();
    expect(appApi.embedWorkspaceAppWindow).toHaveBeenCalledTimes(1);
    expect(appApi.embedWorkspaceAppWindow).toHaveBeenCalledWith({
      workspaceAppId: targets.at(-1),
      previewSeq: currentEmbedPreviewSeq(),
      hostBounds: { x: 10, y: 20, width: 640, height: 480 },
    });
    expect(appApi.releaseEmbeddedWindow).not.toHaveBeenCalled();
  });

  it('退出后不再发送已排队的尺寸更新', async () => {
    resize();
    await useWorkspaceAppStore.getState().releaseEmbeddedWindow();
    await vi.runOnlyPendingTimersAsync();
    expect(appApi.embedWorkspaceAppWindow).not.toHaveBeenCalled();
  });
});
