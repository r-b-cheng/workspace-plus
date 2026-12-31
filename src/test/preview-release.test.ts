import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appApi } from '@/features/api/app-api';
import { currentEmbedPreviewSeq, useWorkspaceAppStore } from '@/features/apps/store/workspace-app-store';
import { mockWorkspaceApp } from '@/test/fixtures';

const bounds = { x: 0, y: 0, width: 640, height: 480 };

function embedded(id: string) {
  return {
    workspaceApp: mockWorkspaceApp({ id }),
    embedded: true,
    fallbackFocused: false,
    reason: null,
  };
}

function delayNextEmbed(id: string) {
  let finish!: () => void;
  const pending = new Promise<ReturnType<typeof embedded>>((resolve) => {
    finish = () => resolve(embedded(id));
  });
  vi.mocked(appApi.embedWorkspaceAppWindow).mockReturnValueOnce(pending);
  return finish;
}

describe('预览释放命令的世代保护', () => {
  const invoke = vi.fn();
  const { embedWorkspaceAppWindow: embed, releaseEmbeddedWindow: exit } = useWorkspaceAppStore.getState();

  beforeEach(() => {
    useWorkspaceAppStore.getState().reset();
    useWorkspaceAppStore.setState({ currentWorkspaceId: 'ws-1' });
    vi.spyOn(appApi, 'embedWorkspaceAppWindow').mockImplementation(async ({ workspaceAppId }) =>
      embedded(workspaceAppId),
    );
    vi.stubGlobal('__TAURI_INVOKE_MOCK__', invoke.mockReset().mockResolvedValue({ released: false }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each(['首次预览', '尺寸更新'])('A → B → A 后，旧 A 的%s成功只清理旧世代', async (operation) => {
    if (operation === '尺寸更新') {
      await embed('a', bounds);
    }
    const finish = delayNextEmbed('a');
    const oldA = embed('a', bounds);
    const firstSeq = currentEmbedPreviewSeq();
    await embed('b', bounds);
    await embed('a', bounds);
    finish();
    await oldA;

    expect(currentEmbedPreviewSeq()).toBeGreaterThan(firstSeq);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('release_embedded_window', {
      workspaceAppId: 'a',
      throughPreviewSeq: firstSeq,
    });
    expect(useWorkspaceAppStore.getState().embeddedWorkspaceAppId).toBe('a');
  });

  it('旧 A 返回时保留新 A 的等待状态', async () => {
    const finishFirst = delayNextEmbed('a');
    const first = embed('a', bounds);
    await embed('b', bounds);
    const finishLatest = delayNextEmbed('a');
    const latest = embed('a', bounds);
    finishFirst();
    await first;
    expect(useWorkspaceAppStore.getState().pendingWorkspaceAppIds).toContain('a');
    finishLatest();
    await latest;
    expect(useWorkspaceAppStore.getState().pendingWorkspaceAppIds).not.toContain('a');
  });

  it('退出 A 后立刻预览 B，延迟的退出命令只覆盖退出前的世代', async () => {
    await embed('a', bounds);
    const firstSeq = currentEmbedPreviewSeq();
    let finish!: () => void;
    invoke.mockReturnValueOnce(new Promise((resolve) => {
      finish = () => resolve({ released: false });
    }));
    const pendingExit = exit();
    await embed('b', bounds);
    finish();
    await pendingExit;

    expect(invoke).toHaveBeenCalledWith('release_embedded_window', {
      throughPreviewSeq: firstSeq,
    });
    expect(useWorkspaceAppStore.getState().embeddedWorkspaceAppId).toBe('b');
  });
});
