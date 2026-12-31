import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { canvasApi } from '@/features/api/canvas-api';
import { snapArrowPoint } from '@/features/canvas/arrow-bindings';
import { WhiteboardPanel } from '@/features/canvas/components/whiteboard-panel';
import { normalizeCanvasScene } from '@/features/canvas/scene';
import { useCanvasStore } from '@/features/canvas/store/canvas-store';
import { mockCanvas } from './fixtures';

vi.mock('@/features/api/canvas-api', () => ({
  canvasApi: { getCanvas: vi.fn(), saveCanvas: vi.fn() },
}));

const store = useCanvasStore.getState;
const box = { type: 'rect', id: 'box', x: 20, y: 40, width: 80, height: 40, fill: '#efefef' } as const;
const oval = { type: 'ellipse', id: 'oval', x: 200, y: 40, width: 160, height: 40 } as const;
const arrow = {
  type: 'arrow', id: 'arrow', x1: 100, y1: 60, x2: 200, y2: 60, color: '#123456', strokeWidth: 3,
  startBinding: { elementId: 'box', x: 1, y: 0.5 },
  endBinding: { elementId: 'oval', x: 0, y: 0.5 },
} as const;

beforeEach(async () => {
  store().reset();
  vi.mocked(canvasApi.getCanvas).mockImplementation(async ({ workspaceId }) => mockCanvas({ workspaceId }));
  vi.mocked(canvasApi.saveCanvas).mockImplementation(async ({ workspaceId, scene }) => mockCanvas({ workspaceId, scene }));
  await store().loadCanvas('ws-1');
  store().upsertSceneElements([arrow, box, oval]);
});

afterEach(() => {
  vi.restoreAllMocks();
  act(() => store().reset());
});

function renderBoard() {
  const view = render(<WhiteboardPanel workspaceId="ws-1" />);
  const layer = screen.getByTestId('canvas-drawing-layer');
  // jsdom lacks pointer capture. Dispatch pointer events to the captured SVG.
  layer.setPointerCapture = vi.fn();
  layer.hasPointerCapture = () => true;
  layer.releasePointerCapture = vi.fn();
  return { ...view, layer, pane: screen.getByTestId('workspace-canvas') };
}

function pointer(target: Element, type: string, clientX: number, clientY: number, shiftKey = false) {
  const event = new MouseEvent(type, { clientX, clientY, shiftKey, bubbles: true, cancelable: true });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  fireEvent(target, event);
}

function select(id: string, shift = false) {
  pointer(screen.getByTestId('canvas-drawing-element-' + id), 'pointerdown', 90, 60, shift);
  pointer(screen.getByTestId('canvas-drawing-layer'), 'pointerup', 90, 60, shift);
}

function clipboard() {
  const data = new Map<string, string>();
  return {
    setData: (type: string, value: string) => data.set(type, value),
    getData: (type: string) => data.get(type) ?? '',
  };
}

it('Shift 多选后跨移动粘贴快照，重映射内部锚点，连续粘贴继续错位', () => {
  const { pane, layer } = renderBoard();
  select('box');
  select('arrow', true);
  expect(pane).toHaveFocus();
  for (const type of ['beforecopy', 'beforepaste']) {
    expect(fireEvent(pane, new Event(type, { bubbles: true, cancelable: true }))).toBe(false);
  }
  expect(layer.querySelectorAll('.canvas-drawing-selection')).toHaveLength(2);
  const clipboardData = clipboard();
  expect(fireEvent.copy(pane, { clipboardData })).toBe(false);
  pointer(screen.getByTestId('canvas-drawing-element-box'), 'pointerdown', 60, 60);
  pointer(layer, 'pointermove', 110, 80);
  pointer(layer, 'pointerup', 110, 80);
  expect(store().scene.elements[0]).toMatchObject({ x1: 150, y1: 80, x2: 250, startBinding: arrow.startBinding });
  expect(store().scene.elements[0]).not.toHaveProperty('endBinding');
  expect(fireEvent.paste(pane, { clipboardData })).toBe(false);
  const [, , , copiedArrow, copiedBox] = store().scene.elements;
  expect(copiedBox).toMatchObject({ type: 'rect', x: 40, y: 60, fill: box.fill });
  expect(copiedArrow).toMatchObject({
    x1: 120, y1: 80, x2: 220, y2: 80, color: arrow.color, strokeWidth: 3,
    startBinding: { ...arrow.startBinding, elementId: copiedBox.id },
  });
  expect(copiedArrow).not.toHaveProperty('endBinding');
  expect(store().selectedElementIds).toEqual([copiedArrow.id, copiedBox.id]);
  fireEvent.paste(pane, { clipboardData });
  expect(store().scene.elements[6]).toMatchObject({ x: 60, y: 80 });
  expect(new Set(store().scene.elements.map(({ id }) => id)).size).toBe(7);
});

it('单独复制箭头完全解绑，快速复制组后方向键只移动副本', () => {
  const { pane } = renderBoard();
  select('arrow');
  const clipboardData = clipboard();
  fireEvent.copy(pane, { clipboardData });
  expect(clipboardData.getData('text/plain')).not.toContain('Binding');
  fireEvent.paste(pane, { clipboardData });
  const free = store().scene.elements[3];
  expect(free).not.toHaveProperty('startBinding');
  expect(free).not.toHaveProperty('endBinding');
  select('arrow');
  select('oval', true);
  select('box', true);
  select('oval', true);
  expect(fireEvent.keyDown(pane, { key: 'd', metaKey: true })).toBe(false);
  fireEvent.keyDown(pane, { key: 'ArrowRight' });
  const elements = store().scene.elements;
  expect(elements.slice(0, 3)).toMatchObject([arrow, box, oval]);
  expect(elements[4]).toMatchObject({ x1: 121, x2: 221, startBinding: { elementId: elements[5].id } });
  expect(elements[5]).toMatchObject({ x: 41 });
});

it('输入、画布失焦和预览时避让快捷键，剪贴板混有图片时优先添加图片', () => {
  const addImage = vi.spyOn(store(), 'addImageFromFile').mockResolvedValue(null);
  const { pane, rerender } = renderBoard();
  select('arrow');
  const clipboardData = clipboard();
  fireEvent.copy(pane, { clipboardData });
  const image = new File(['image'], 'sample.png', { type: 'image/png' });
  fireEvent.paste(pane, { clipboardData: { ...clipboardData, files: [image] } });
  expect(addImage).toHaveBeenCalledWith(image, 'clipboard', expect.anything());
  const input = document.createElement('textarea');
  pane.append(input);
  select('box', true);
  const saved = store().scene;
  const settings = document.createElement('button');
  document.body.append(settings);
  for (const target of [input, screen.getByTestId('whiteboard-more-button'), settings]) {
    target.focus();
    expect(fireEvent.copy(target, { clipboardData })).toBe(true);
    expect(fireEvent.paste(target, { clipboardData })).toBe(true);
    expect(fireEvent.keyDown(target, { key: 'd', metaKey: true })).toBe(true);
    for (const key of ['ArrowRight', 'Backspace', 'Delete']) {
      fireEvent.keyDown(target, { key });
      expect(store().scene).toBe(saved);
    }
  }
  settings.remove();
  input.remove();
  pane.focus();
  expect(fireEvent.keyDown(pane, { key: 'Backspace' })).toBe(false);
  expect(store().scene.elements).toEqual([oval]);
  rerender(<WhiteboardPanel workspaceId="ws-1" previewActive />);
  expect(fireEvent.paste(pane, { clipboardData })).toBe(true);
  expect(store().scene.elements).toHaveLength(1);
});

it('绘制时双端预览，拖动端点离开后只解除该端，再次接近可重绑', () => {
  const { layer } = renderBoard();
  act(() => store().setDrawingTool('arrow'));
  pointer(layer, 'pointerdown', 104, 60);
  pointer(layer, 'pointermove', 194, 60);
  expect(layer.querySelectorAll('circle')).toHaveLength(2);
  pointer(layer, 'pointerup', 194, 60);
  const created = store().scene.elements[3];
  expect(created).toMatchObject({ startBinding: arrow.startBinding, endBinding: arrow.endBinding, x1: 100, x2: 200 });
  act(() => store().setDrawingTool('select'));
  select(created.id);
  const handle = screen.getByTestId('canvas-drawing-handle-' + created.id + '-end');
  pointer(handle, 'pointerdown', 200, 60);
  pointer(layer, 'pointermove', 150, 20);
  pointer(layer, 'pointerup', 150, 20);
  expect(store().scene.elements[3]).not.toHaveProperty('endBinding');
  expect(store().scene.elements[3]).toMatchObject({ startBinding: arrow.startBinding, x2: 150, y2: 20 });
  pointer(handle, 'pointerdown', 150, 20);
  pointer(layer, 'pointermove', 280, 36);
  pointer(layer, 'pointerup', 280, 36);
  expect(store().scene.elements[3]).toMatchObject({ endBinding: { elementId: 'oval', x: 0.5, y: 0 } });
});

it('预览与落笔路径一致，命中层包含开口箭头的两翼，复制平移保留笔触', () => {
  const { layer, pane } = renderBoard();
  const paths = (id: string) => Array.from(
    screen.getByTestId('canvas-drawing-element-' + id).querySelectorAll('path'),
    path => path.getAttribute('d'),
  );
  for (const tool of ['arrow', 'rect', 'line', 'ellipse', 'pen'] as const) {
    act(() => store().setDrawingTool(tool));
    pointer(layer, 'pointerdown', 60, 200);
    pointer(layer, 'pointermove', 90, 220);
    pointer(layer, 'pointermove', 310, 335);
    const preview = paths('draft-preview');
    expect(preview.join()).not.toMatch(/NaN|Infinity/);
    if (tool === 'pen') expect(preview[0]).toMatch(/ Q.*Z/);
    pointer(layer, 'pointerup', 310, 335);
    const created = store().scene.elements.at(-1)!;
    expect(paths(created.id)).toEqual(preview);
    expect(created).toMatchObject({ color: '#1e1e1e', strokeWidth: 2 });
    expect(created).not.toHaveProperty('d');
    if (tool === 'arrow') {
      expect(preview[0]).toEqual(preview[1]);
      expect(preview[0]).toMatch(/C.*M[^Z]*Q[^Z]*Q[^Z]*$/s);
      act(() => store().setDrawingTool('select'));
      const ink = screen.getByTestId('canvas-drawing-element-' + created.id);
      pointer(ink.querySelector('path')!, 'pointerdown', 287, 332);
      pointer(layer, 'pointerup', 287, 332);
      fireEvent.keyDown(pane, { key: 'd', metaKey: true });
      const copy = store().scene.elements.at(-1)!;
      expect(copy.id).not.toBe(created.id);
      expect(paths(copy.id)).toEqual(preview);
    }
  }
});

it('场景轮廓预算耗尽时，新增笔迹的预览和落笔都采用相同原轨迹', () => {
  // Each stroke reserves 44 + 4 × 245 = 1024 outline points.
  store().upsertSceneElements(Array.from({ length: 32 }, (_, y) => ({
    id: 'stroke-' + y, type: 'path',
    points: Array.from({ length: 245 }, (_, i): [number, number] => [i * 5, y]),
  })));
  const { layer } = renderBoard();
  act(() => store().setDrawingTool('pen'));
  pointer(layer, 'pointerdown', 50, 200);
  pointer(layer, 'pointermove', 75, 220);
  pointer(layer, 'pointermove', 120, 230);
  const path = (id: string) => screen.getByTestId('canvas-drawing-element-' + id).querySelector('path')!.getAttribute('d');
  const preview = path('draft-preview');
  expect(preview).toMatch(/^M[^Q]+L/);
  pointer(layer, 'pointerup', 120, 230);
  expect(path(store().scene.elements.at(-1)!.id)).toBe(preview);
});

it('圆角按圆弧吸附，缩放矩形后保留角度，旧方角绑定也贴合轮廓', () => {
  const target = { ...box, width: 320, height: 160 };
  const offset = 32 * (1 - Math.SQRT1_2);
  expect(snapArrowPoint([target], { x: 20, y: 40 }, 2).binding).toBeUndefined();
  const snap = snapArrowPoint([target], { x: 29, y: 49 }, 2);
  expect(snap.x).toBeCloseTo(20 + offset);
  expect(snap.y).toBeCloseTo(40 + offset);
  store().upsertSceneElements([target, { ...arrow, startBinding: snap.binding }]);
  store().upsertSceneElements([{ ...target, width: 640 }]);
  const endpoint = { x1: expect.closeTo(snap.x), y1: expect.closeTo(snap.y) };
  expect(store().scene.elements[0]).toMatchObject(endpoint);
  const scene = normalizeCanvasScene({ elements: [target, { ...arrow, startBinding: { elementId: 'box', x: 0, y: 0 } }] });
  expect(scene.elements[1]).toMatchObject(endpoint);
});

it.each([{ widths: [100] }, { widths: [300, 200, 100] }])(
  '矩形缩窄到 $widths 后保存重载，恢复原宽仍使用最初的顶边锚点',
  async ({ widths }) => {
    const target = { ...box, x: 0, y: 0, width: 1000, height: 200 };
    const startBinding = snapArrowPoint([target], { x: 100, y: 0 }, 1).binding;
    expect(startBinding).toEqual({ elementId: box.id, x: 0.1, y: 0 });
    store().upsertSceneElements([target, { ...arrow, startBinding }]);
    for (const width of widths) store().upsertSceneElements([{ ...target, width }]);
    const projected = {
      startBinding,
      x1: expect.closeTo(22 - 22 * 12 / Math.hypot(12, 22)),
      y1: expect.closeTo(22 - 22 * 22 / Math.hypot(12, 22)),
    };
    expect(store().scene.elements[0]).toMatchObject(projected);
    await store().flushSave();
    const saved = vi.mocked(canvasApi.saveCanvas).mock.calls.at(-1)![0].scene!;
    expect(saved.elements[0]).toMatchObject(projected);
    await store().loadCanvas('ws-2');
    // Rust reconstructs absolute coordinates from the unrounded box on read.
    Object.assign(saved.elements[0], { x1: 10, y1: 0 });
    vi.mocked(canvasApi.getCanvas).mockResolvedValueOnce(mockCanvas({ scene: saved }));
    await store().loadCanvas('ws-1');
    expect(store().scene.elements[0]).toMatchObject(projected);
    store().upsertSceneElements([target]);
    expect(store().scene.elements[0]).toMatchObject({ startBinding, x1: 100, y1: 0 });
  },
);

it('Shift 拖动端点时避开偏离锁定轴的边，允许吸附同轴目标', () => {
  store().upsertSceneElements([{ ...box, id: 'below', x: 125, y: 66, width: 50 }]);
  const { layer } = renderBoard();
  select('arrow');
  pointer(screen.getByTestId('canvas-drawing-handle-arrow-end'), 'pointerdown', 200, 60, true);
  pointer(layer, 'pointermove', 150, 63, true);
  expect(store().scene.elements[0]).toMatchObject({ x2: 150, y2: 60 });
  expect(store().scene.elements[0]).not.toHaveProperty('endBinding');
  pointer(layer, 'pointermove', 196, 63, true);
  pointer(layer, 'pointerup', 196, 63, true);
  expect(store().scene.elements[0]).toMatchObject({ x2: 200, y2: 60, endBinding: arrow.endBinding });
});

it('目标移动缩放后保存重载，删除时保留最后位置，损坏锚点不影响合法端点', async () => {
  const { layer, unmount } = renderBoard();
  pointer(screen.getByTestId('canvas-drawing-element-box'), 'pointerdown', 60, 60);
  pointer(layer, 'pointermove', 100, 60);
  pointer(layer, 'pointerup', 100, 60);
  expect(store().scene.elements[0]).toMatchObject({ x1: 140, y1: 60 });
  pointer(screen.getByTestId('canvas-drawing-handle-box-se'), 'pointerdown', 140, 80);
  pointer(layer, 'pointermove', 220, 120);
  pointer(layer, 'pointerup', 220, 120);
  unmount();
  await store().flushSave();
  const saved = vi.mocked(canvasApi.saveCanvas).mock.calls.at(-1)![0].scene!;
  expect(saved.elements[0]).toMatchObject({ x1: 220, y1: 80, endBinding: arrow.endBinding });
  await store().loadCanvas('ws-2');
  vi.mocked(canvasApi.getCanvas).mockResolvedValueOnce(mockCanvas({ scene: saved }));
  await store().loadCanvas('ws-1');
  store().removeSceneElements(['box']);
  expect(store().scene.elements[0]).toMatchObject({ x1: 220, y1: 80, endBinding: arrow.endBinding });
  expect(store().scene.elements[0]).not.toHaveProperty('startBinding');
  const scene = normalizeCanvasScene({ elements: [{ ...arrow, startBinding: { ...arrow.startBinding, x: -1 } }, box, oval] });
  expect(scene.elements[0]).not.toHaveProperty('startBinding');
  expect(scene.elements[0]).toMatchObject({ endBinding: arrow.endBinding });
});

it('跨任务粘贴路径、线和文字时保留样式，普通文本和残缺的绘图粘贴不写入场景', async () => {
  store().upsertSceneElements([
    { id: 'p', type: 'path', points: [[-10, 1], [0, 3]], strokeWidth: 8 },
    { id: 'l', type: 'line', x1: 4, y1: 5, x2: 6, y2: 7, color: '#aabbcc' },
    { id: 't', type: 'text', x: 12, y: 34, text: '首行\n次行', fontSize: 16 },
  ]);
  const { pane, unmount } = renderBoard();
  select('p');
  select('l', true);
  select('t', true);
  const clipboardData = clipboard();
  fireEvent.copy(pane, { clipboardData });
  unmount();
  await store().loadCanvas('ws-2');
  render(<WhiteboardPanel workspaceId="ws-2" />);
  const nextPane = screen.getByTestId('workspace-canvas');
  nextPane.focus();
  fireEvent.paste(nextPane, { clipboardData });
  expect(store().scene.elements).toMatchObject([
    { type: 'path', points: [[10, 21], [20, 23]], strokeWidth: 8 },
    { type: 'line', x1: 24, y1: 25, x2: 26, y2: 27, color: '#aabbcc' },
    { type: 'text', x: 32, y: 54, text: '首行\n次行', fontSize: 16 },
  ]);
  const pasted = store().scene;
  for (const text of ['ordinary text', clipboardData.getData('text/plain').slice(0, -1)]) {
    clipboardData.setData('text/plain', text);
    expect(fireEvent.paste(nextPane, { clipboardData })).toBe(true);
    expect(store().scene).toBe(pasted);
  }
});

it('按屏幕距离吸附，扁椭圆斜边可命中，重叠时优先上层', () => {
  expect(snapArrowPoint([box], { x: 108, y: 60 }, 2).binding).toBeUndefined();
  expect(snapArrowPoint([box], { x: 108, y: 60 }, 0.5).binding).toEqual(arrow.startBinding);
  const flat = { ...oval, width: 800 };
  const snap = snapArrowPoint([flat], { x: 840, y: 36 }, 1);
  expect(snap.binding?.elementId).toBe(oval.id);
  expect(snap.y).toBeCloseTo(44, 1);
  expect(snapArrowPoint([box, { ...box, id: 'top' }], { x: 99, y: 60 }, 1).binding?.elementId).toBe('top');
});
