import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { canvasApi } from '@/features/api/canvas-api';
import { WhiteboardPanel } from '@/features/canvas/components/whiteboard-panel';
import { fromPersistedCanvasNode, productNodeFromInput } from '@/features/canvas/persist';
import { missingResources, resourceAppId, resourceBinding, resourceGrid } from '@/features/canvas/resource-layout';
import { flushCanvasBeforeClose, useCanvasStore } from '@/features/canvas/store/canvas-store';
import { mockCanvas, mockCanvasNode, mockWorkspaceApp } from './fixtures';

vi.mock('@/features/api/canvas-api', () => ({
  canvasApi: { getCanvas: vi.fn(), saveCanvas: vi.fn(), saveCanvasAsset: vi.fn() },
}));

const store = useCanvasStore.getState;
const apps = ['a', 'b', 'c', 'd'].map((id) => mockWorkspaceApp({ id, name: 'App ' + id }));
const ids = apps.map((app) => app.id);

function positions() {
  return Object.fromEntries(store().nodes.filter(resourceAppId).map((node) => [
    resourceAppId(node), { x: node.x, y: node.y },
  ]));
}

function moveFirstCard() {
  const first = store().nodes.find((node) => resourceAppId(node) === 'a')!;
  const moved = { ...fromPersistedCanvasNode(first), position: { x: -20, y: 28 } };
  store().commitNodeGeometry('ws-1', [moved]);
}

beforeEach(async () => {
  vi.clearAllMocks();
  store().reset();
  vi.mocked(canvasApi.getCanvas).mockImplementation(async ({ workspaceId }) => mockCanvas({ workspaceId }));
  vi.mocked(canvasApi.saveCanvas).mockImplementation(async ({ workspaceId, nodes, scene }) => mockCanvas({
    workspaceId, nodes: nodes.map((node) => productNodeFromInput(workspaceId, node)), scene,
  }));
  await store().loadCanvas('ws-1');
});

afterEach(() => act(() => store().reset()));

describe('资源卡片布局', () => {
  it('按关联顺序排列，避开存量卡片，窄画布单列，重复关联不覆盖位置', () => {
    const legacy = mockCanvasNode({ nodeType: 'app_note', metadataJson: '{"workspaceAppId":"a"}' });
    useCanvasStore.setState({ nodes: [legacy] });
    store().layoutResources('ws-1', ids, 1100, 'attach');
    const { a, b, c, d } = positions();
    expect(a.y).toBeGreaterThan(legacy.y + legacy.height!);
    expect(a.x).toBeLessThan(b.x);
    expect(c.y).toBe(a.y);
    expect(d.y).toBeGreaterThan(a.y);
    expect(d.x).toBe(a.x);
    expect(store().nodes[0]).toBe(legacy);
    expect(fromPersistedCanvasNode(legacy).type).toBe('markdown');
    const narrow = resourceGrid(ids, 320, [], store().scene);
    expect(narrow.get('b')!.x).toBe(narrow.get('a')!.x);
    expect(narrow.get('b')!.y).toBeGreaterThan(narrow.get('a')!.y);
    moveFirstCard();
    expect(store().layoutResources('ws-1', ids, 1100, 'attach')).toBe(false);
    expect(positions().a).toEqual({ x: -20, y: 28 });
    expect(store().nodes).toHaveLength(5);
  });

  it('持久化拖动位置、整理与单次撤销，保留后续卡片和绘图，拒绝其他任务的变更', async () => {
    store().layoutResources('ws-1', ids, 1100, 'attach');
    const aligned = positions();
    moveFirstCard();
    const moved = positions();
    await store().flushSave();
    expect(canvasApi.saveCanvas).toHaveBeenCalledWith(expect.objectContaining({
      nodes: expect.arrayContaining([expect.objectContaining({ ...moved.a, nodeType: 'app_note' })]),
    }));
    expect(store().layoutResources('ws-1', ids, 1100, 'tidy')).toBe(true);
    expect(positions()).toEqual(aligned);
    expect(store().layoutResources('ws-1', ids, 1100, 'tidy')).toBe(false);
    await store().flushSave();
    const saved = mockCanvas({ nodes: store().nodes });
    await store().loadCanvas('ws-2');
    expect(store().layoutResources('ws-1', ids, 1100, 'undo')).toBe(false);
    expect(store().nodes).toEqual([]);
    vi.mocked(canvasApi.getCanvas).mockResolvedValueOnce(saved);
    await store().loadCanvas('ws-1');
    const note = store().createCard('sticky')!;
    store().updateNodeFields(note.id, { contentMarkdown: '保留' });
    const drawing = { type: 'text', id: 'label', x: 95, y: 84, text: '保留' } as const;
    store().upsertSceneElements([drawing]);
    expect(store().layoutResources('ws-1', ids, 1100, 'undo')).toBe(true);
    expect(positions()).toEqual(moved);
    expect(store().layoutResources('ws-1', ids, 1100, 'undo')).toBe(false);
    expect(store().nodes.find((node) => node.id === note.id)?.contentMarkdown).toBe('保留');
    expect(store().scene.elements[0]).toMatchObject(drawing);
  });

  it('附加资源避开后来移动的便签，并在重新关联后分开重叠资源', () => {
    const note = mockCanvasNode({ nodeType: 'sticky', x: 40, y: 132, width: 300, height: 170 });
    const added = missingResources('ws-1', [note], new Map([['a', { x: 40, y: 132 }]]));
    expect(added[0].y).toBeGreaterThanOrEqual(note.y + note.height!);

    store().layoutResources('ws-1', ['a', 'b'], 320, 'attach');
    store().layoutResources('ws-1', ['b'], 320, 'tidy');
    expect(positions().a).not.toEqual(positions().b);
    const beforeRelink = positions();
    expect(store().layoutResources('ws-1', ['b', 'a'], 320, 'attach')).toBe(false);
    expect(positions()).toEqual(beforeRelink);
    expect(positions().a).not.toEqual(positions().b);
  });

  it('重新关联旧卡片时只移动被新位置遮挡的旧卡片', () => {
    store().layoutResources('ws-1', ['a', 'b'], 774, 'attach');
    const a = store().nodes.find((node) => resourceAppId(node) === 'a')!;
    const b = store().nodes.find((node) => resourceAppId(node) === 'b')!;
    store().layoutResources('ws-1', ['b'], 774, 'attach');
    useCanvasStore.setState({ nodes: store().nodes.map((node) => node.id === b.id ? { ...node, x: a.x, y: a.y } : node) });
    expect(store().layoutResources('ws-1', ['b', 'a'], 774, 'attach')).toBe(true);
    const restored = store().nodes.find((node) => node.id === a.id)!;
    expect(restored.y).toBeGreaterThan(a.y);
    expect(store().nodes.find((node) => node.id === b.id)).toMatchObject({ x: a.x, y: a.y });
  });

  it('重新打开画布时保留已有卡片手动重叠的位置', () => {
    store().layoutResources('ws-1', ['a', 'b'], 320, 'attach');
    const a = store().nodes.find((node) => resourceAppId(node) === 'a')!;
    const b = store().nodes.find((node) => resourceAppId(node) === 'b')!;
    useCanvasStore.setState({ nodes: store().nodes.map((node) => node.id === b.id ? { ...node, x: a.x + 2, y: a.y + 2 } : node) });
    const before = positions();
    expect(store().layoutResources('ws-1', ['a', 'b'], 320, 'attach')).toBe(false);
    expect(positions()).toEqual(before);
  });

  it('撤销整理同时消费已移出资源的旧撤销记录', () => {
    store().layoutResources('ws-1', ['a', 'b'], 320, 'attach');
    moveFirstCard();
    expect(store().layoutResources('ws-1', ['a', 'b'], 320, 'tidy')).toBe(true);
    expect(store().layoutResources('ws-1', ['a'], 320, 'undo')).toBe(true);
    expect(store().nodes.every((node) => !resourceBinding(node)?.beforeTidy)).toBe(true);
    expect(store().layoutResources('ws-1', ['a', 'b'], 320, 'undo')).toBe(false);
  });

  it('资源列表加载期间不把暂时的空列表当成解除关联', () => {
    store().layoutResources('ws-1', ['a', 'b'], 320, 'attach');
    moveFirstCard();
    store().layoutResources('ws-1', ['a', 'b'], 320, 'tidy');
    expect(store().nodes.some((node) => Boolean(resourceBinding(node)?.beforeTidy))).toBe(true);
    const saved = store().nodes;
    const { rerender } = render(<WhiteboardPanel workspaceId="ws-1" resourcesReady={false} />);
    expect(store().nodes).toEqual(saved);
    rerender(<WhiteboardPanel workspaceId="ws-1" workspaceApps={apps.slice(0, 2)} resourcesReady />);
    expect(store().nodes).toEqual(saved);
  });

  it('未关联资源独占旧撤销记录时先消费旧记录，再重新关联也无法撤销', () => {
    store().layoutResources('ws-1', ['a', 'b'], 320, 'attach');
    moveFirstCard();
    expect(store().layoutResources('ws-1', ['a', 'b'], 320, 'tidy')).toBe(true);
    expect(store().layoutResources('ws-1', ['b'], 320, 'attach')).toBe(true);
    expect(store().nodes.filter((node) => resourceAppId(node) === 'a').every((node) => !resourceBinding(node)?.beforeTidy)).toBe(true);
    store().layoutResources('ws-1', ['b'], 320, 'undo');
    store().layoutResources('ws-1', ['a', 'b'], 320, 'attach');
    expect(store().layoutResources('ws-1', ['a', 'b'], 320, 'undo')).toBe(false);
  });

  it('原生预览覆盖画布时不接收全局图片粘贴', () => {
    const image = new File(['image'], 'draft.png', { type: 'image/png' });
    const clipboardData = { files: [image], items: [] };
    const { rerender } = render(<WhiteboardPanel workspaceId="ws-1" previewActive />);
    const hiddenPaste = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(hiddenPaste, 'clipboardData', { value: clipboardData });
    fireEvent(window, hiddenPaste);
    expect(hiddenPaste.defaultPrevented).toBe(false);
    expect(store().nodes).toHaveLength(0);
    rerender(<WhiteboardPanel workspaceId="ws-1" />);
    const visiblePaste = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(visiblePaste, 'clipboardData', { value: clipboardData });
    fireEvent(window, visiblePaste);
    expect(visiblePaste.defaultPrevented).toBe(true);
  });

  it('退出等待系统剪贴板返回图片，写入资源和画布后才能关闭', async () => {
    let finish!: (image: Blob) => void;
    const image = new Promise<Blob>((resolve) => { finish = resolve; });
    const getType = vi.fn(() => image);
    const read = async () => [{ types: ['image/png'], getType }];
    const previous = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { read } });
    try {
      vi.mocked(canvasApi.saveCanvasAsset).mockResolvedValueOnce({
        id: 'asset-1', assetType: 'canvas_image', fileName: 'shot.png', mimeType: 'image/png',
        storagePath: 'asset-1.png', source: 'clipboard', createdAt: '2026-08-21T10:00:00Z',
      });
      render(<WhiteboardPanel workspaceId="ws-1" />);
      fireEvent.paste(window, { clipboardData: { files: [], items: [] } });
      await vi.waitFor(() => expect(getType).toHaveBeenCalledWith('image/png'));
      const closing = flushCanvasBeforeClose();
      await act(async () => {
        finish(new Blob(['png'], { type: 'image/png' }));
        expect(await closing).toBe(true);
      });
      expect(canvasApi.saveCanvas).toHaveBeenCalledWith(expect.objectContaining({
        nodes: [expect.objectContaining({ assetId: 'asset-1' })],
      }));
    } finally {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: previous });
    }
  });

  it('异步剪贴板读取期间进入预览，不把图片添加到隐藏画布', async () => {
    let finishRead!: (items: unknown[]) => void;
    const read = vi.fn().mockReturnValue(new Promise((resolve) => { finishRead = resolve; }));
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { read } });
    const { rerender } = render(<WhiteboardPanel workspaceId="ws-1" />);
    fireEvent.paste(window, { clipboardData: { files: [], items: [] } });
    expect(read).toHaveBeenCalledTimes(1);
    rerender(<WhiteboardPanel workspaceId="ws-1" previewActive />);
    await act(async () => finishRead([{ types: ['image/png'], getType: () => Promise.resolve(new Blob(['image'], { type: 'image/png' })) }]));
    expect(store().nodes).toHaveLength(0);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  });

  it('读取失败时无法由资源列表或快捷键触发写入', async () => {
    vi.mocked(canvasApi.getCanvas).mockRejectedValueOnce(new Error('读取失败'));
    await store().loadCanvas('ws-1');
    render(<WhiteboardPanel workspaceId="ws-1" workspaceApps={apps} />);
    expect(screen.getByRole('alert')).toHaveTextContent('读取失败');
    expect(store().layoutResources('ws-1', ids, 1024, 'attach')).toBe(false);
    fireEvent.keyDown(window, { key: 'K', metaKey: true, shiftKey: true });
    await store().flushSave();
    expect(canvasApi.saveCanvas).not.toHaveBeenCalled();
  });
});

describe('画布工具与卡片', () => {
  it('从卡片主体拖动后，React Flow 只提交移动的坐标', () => {
    const onActivateApp = vi.fn();
    render(<WhiteboardPanel workspaceId="ws-1" workspaceApps={apps} onActivateApp={onActivateApp} />);
    const before = positions();
    const first = screen.getAllByTestId('canvas-resource-card')[0];
    function dragEvent(type: string, dx: number) {
      const event = new MouseEvent(type, {
        bubbles: true, buttons: type === 'mouseup' ? 0 : 1,
        clientX: before.a.x + 35 + dx, clientY: before.a.y + 25,
      });
      // D3 requires the event's originating window, omitted by jsdom.
      Object.defineProperty(event, 'view', { value: window });
      return event;
    }
    fireEvent(within(first).getByLabelText(/切换窗口/), dragEvent('mousedown', 0));
    fireEvent(window, dragEvent('mousemove', 5));
    fireEvent(window, dragEvent('mousemove', 50));
    fireEvent(window, dragEvent('mouseup', 50));
    expect(positions().a).not.toEqual(before.a);
    expect(positions().b).toEqual(before.b);
    expect(onActivateApp).not.toHaveBeenCalled();
  });

  it('按任务和关联 ID 去重，运行、关闭、待处理及移除分别走真实回调', async () => {
    const user = userEvent.setup();
    const onActivateApp = vi.fn();
    const onRemoveApp = vi.fn();
    const onReopenApp = vi.fn();
    const closed = mockWorkspaceApp({ id: 'closed', name: '关闭的应用', status: 'closed' });
    const foreign = mockWorkspaceApp({ workspaceId: 'ws-2' });
    const { rerender } = render(<WhiteboardPanel
      workspaceId="ws-1"
      workspaceApps={[apps[0], apps[0], apps[1], foreign, closed]}
      pendingAppIds={['b']}
      onActivateApp={onActivateApp}
      onReopenApp={onReopenApp}
      onRemoveApp={onRemoveApp}
    />);
    const cards = screen.getAllByTestId('canvas-resource-card');
    expect(cards).toHaveLength(3);
    fireEvent.click(within(cards[0]).getByLabelText(/切换窗口/));
    expect(onActivateApp).toHaveBeenCalledWith(apps[0]);
    expect(within(cards[1]).getByLabelText(/切换窗口/)).toBeDisabled();
    fireEvent.click(within(cards[2]).getByLabelText(/重新打开/));
    expect(onReopenApp).toHaveBeenCalledWith(closed);
    await user.click(within(cards[2]).getByLabelText(/移出工作区/));
    expect(onRemoveApp).toHaveBeenCalledWith(closed);
    rerender(<WhiteboardPanel workspaceId="ws-1" workspaceApps={[apps[1]]} />);
    expect(screen.getAllByTestId('canvas-resource-card')).toHaveLength(1);
  });

  it('快捷键避开输入与搜索，菜单支持方向键、返回焦点、重置视图和撤销整理', async () => {
    const user = userEvent.setup();
    render(<WhiteboardPanel workspaceId="ws-1" workspaceApps={apps} />);
    const more = screen.getByTestId('whiteboard-more-button');
    const aligned = positions();
    act(moveFirstCard);
    const moved = positions();
    await user.click(more);
    expect(screen.getByRole('menuitem', { name: '整理资源卡片' })).toHaveFocus();
    expect(screen.getByRole('menuitem', { name: '撤销上次整理' })).toBeDisabled();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: '重置视图' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(more).toHaveFocus();
    fireEvent.keyDown(window, { key: '0' });
    expect(positions()).toEqual(moved);
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(positions()).toEqual(moved);
    fireEvent.keyDown(window, { key: 'K', metaKey: true, shiftKey: true });
    expect(positions()).toEqual(aligned);
    await user.click(more);
    await user.click(screen.getByRole('menuitem', { name: '撤销上次整理' }));
    expect(positions()).toEqual(moved);
    await user.click(screen.getByLabelText('添加便签'));
    const note = screen.getByLabelText('便签内容');
    await user.type(note, 'n0');
    fireEvent.keyDown(note, { key: 'K', metaKey: true, shiftKey: true });
    expect(positions()).toEqual(moved);
    expect(screen.getByLabelText('便签内容')).toHaveValue('n0');
  });

  it('工具栏有焦点时删除键不删除选中卡片，抓手清除绘图选中', async () => {
    const user = userEvent.setup();
    render(<WhiteboardPanel workspaceId="ws-1" workspaceApps={apps} />);
    await user.click(screen.getByLabelText('添加便签'));
    const onDocumentKey = vi.fn();
    document.addEventListener('keydown', onDocumentKey);
    const more = screen.getByRole('button', { name: '白板更多操作' });
    await user.click(more);
    fireEvent.keyDown(screen.getByRole('menuitem', { name: '重置视图' }), { key: 'Backspace' });
    expect(store().nodes).toHaveLength(5);
    expect(onDocumentKey).not.toHaveBeenCalled();
    document.removeEventListener('keydown', onDocumentKey);
    act(() => store().setSelectedElementIds(['drawing-1']));
    await user.click(screen.getByLabelText('抓手'));
    expect(store().selectedElementIds).toEqual([]);
  });

  it('可编辑便签和清单，保存可读的清单状态', async () => {
    const user = userEvent.setup();
    render(<WhiteboardPanel workspaceId="ws-1" />);
    await user.click(screen.getByText('添加第一张便签'));
    await user.type(screen.getByLabelText('便签标题'), '设计');
    await user.type(screen.getByLabelText('便签内容'), '哑光');
    await user.click(screen.getByLabelText('添加清单'));
    await user.type(screen.getByLabelText('清单第 1 项'), '打样');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByText('添加一项'));
    await user.type(screen.getByLabelText('清单第 2 项'), '检查');
    expect(screen.getByText('1 / 2')).toBeInTheDocument();
    await act(async () => store().flushSave());
    expect(store().nodes).toMatchObject([
      { nodeType: 'sticky', title: '设计', contentMarkdown: '哑光' },
      { nodeType: 'todo', contentMarkdown: '- [x] 打样\n- [ ] 检查' },
    ]);
    await user.click(screen.getByLabelText('删除第 2 项'));
    await user.click(screen.getByLabelText('删除第 1 项'));
    expect(screen.getByText('0 / 0')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });
});
