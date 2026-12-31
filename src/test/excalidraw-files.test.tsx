import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { saveExcalidrawFile } from '@/features/api/excalidraw-api';
import { StudioToolbar } from '@/features/canvas/components/studio-toolbar';
import { emptyCanvasScene } from '@/features/canvas/scene';
import { useCanvasStore } from '@/features/canvas/store/canvas-store';
import { mockCanvasNode } from '@/test/fixtures';

vi.mock('@/features/api/excalidraw-api', () => ({ saveExcalidrawFile: vi.fn() }));

const existing = { id: 'same', type: 'text', text: '原文', x: 12, y: 3 } as const;
const card = mockCanvasNode({ title: '内部笔记' });
const input = new File([JSON.stringify({
  type: 'excalidraw', version: 2, files: {}, appState: {},
  elements: [
    { id: 'same', type: 'rectangle', x: 10, y: 20, width: 80, height: 60, strokeWidth: 2, strokeColor: '#777' },
    { id: 'other', type: 'diamond' },
  ],
})], 'example.excalidraw');

function toolbar() {
  const user = userEvent.setup();
  render(<StudioToolbar
    disabled={false} count={0} canUndo={false} hand={false}
    onHand={vi.fn()} onCreate={vi.fn()} onImages={vi.fn()} onLayout={vi.fn()} onReset={vi.fn()} onFit={vi.fn()}
  />);
  return user;
}

describe('工作室文件菜单', () => {
  beforeEach(() => {
    useCanvasStore.setState({
      workspaceId: 'ws-1', hydratedWorkspaceId: 'ws-1', nodes: [card],
      scene: { ...emptyCanvasScene(), elements: [existing] },
    });
    vi.mocked(saveExcalidrawFile).mockReset().mockResolvedValue(true);
  });
  afterEach(() => {
    act(() => useCanvasStore.getState().reset());
  });

  it('同名导入默认取消，明确同意后新增、选中并自动安排保存', async () => {
    const user = toolbar();
    await user.click(screen.getByRole('button', { name: '文件' }));
    const item = screen.getByRole('menuitem', { name: /导入/ });
    expect(item).toHaveFocus();
    await user.click(item);
    const picker = screen.getByLabelText('选择 Excalidraw 文件');
    await user.upload(picker, input);
    expect(await screen.findByRole('dialog')).toHaveTextContent('diamond');
    expect(screen.getByText('取消')).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(useCanvasStore.getState().dirty).toBe(false);
    await user.upload(picker, input);
    await user.click(await screen.findByText('接受限制并导入'));
    const { scene, selectedElementIds, nodes, dirty } = useCanvasStore.getState();
    expect(scene.elements).toHaveLength(2);
    expect(scene.elements[0]).toEqual(existing);
    expect(scene.elements[1]).toMatchObject({ type: 'rect', color: '#777' });
    expect(selectedElementIds).toEqual([scene.elements[1].id]);
    expect(nodes).toEqual([card]);
    expect(dirty).toBe(true);
  });

  it('切换任务丢弃待确认导入，重新选择损坏文件只显示错误', async () => {
    const user = toolbar();
    await user.upload(screen.getByLabelText('选择 Excalidraw 文件'), input);
    await screen.findByText('接受限制并导入');
    act(() => useCanvasStore.setState({ workspaceId: 'ws-2', hydratedWorkspaceId: 'ws-2', scene: emptyCanvasScene() }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.upload(screen.getByLabelText('选择 Excalidraw 文件'), new File(['{'], 'bad.excalidraw'));
    expect(await screen.findByRole('dialog')).toHaveTextContent('JSON');
    expect(screen.queryByText(/确认导入/)).toBeNull();
    expect(useCanvasStore.getState().scene.elements).toEqual([]);
  });

  it('含卡片的导出需同意，原生保存仅接收绘图数据', async () => {
    const user = toolbar();
    const openExport = async () => {
      await user.click(screen.getByRole('button', { name: '文件' }));
      await user.click(screen.getByRole('menuitem', { name: /导出/ }));
      expect(screen.getByRole('dialog')).toHaveTextContent('任务卡片');
    };
    await openExport();
    await user.keyboard('{Escape}');
    expect(saveExcalidrawFile).not.toHaveBeenCalled();
    await openExport();
    await user.click(screen.getByText('接受限制并导出'));
    expect(saveExcalidrawFile).toHaveBeenCalledTimes(1);
    const [json] = vi.mocked(saveExcalidrawFile).mock.calls[0];
    expect(json).toContain('原文');
    expect(json).not.toContain('内部笔记');
    expect(useCanvasStore.getState().dirty).toBe(false);
  });

  it('仅有卡片时说明限制并禁止写出空文件', async () => {
    useCanvasStore.setState({ scene: emptyCanvasScene() });
    const user = toolbar();
    await user.click(screen.getByRole('button', { name: '文件' }));
    await user.click(screen.getByRole('menuitem', { name: /导出/ }));
    expect(screen.getByRole('dialog')).toHaveTextContent('没有可导出的绘图对象');
    expect(screen.queryByText('接受限制并导出')).toBeNull();
    await user.keyboard('{Enter}');
    expect(saveExcalidrawFile).not.toHaveBeenCalled();
  });
});
