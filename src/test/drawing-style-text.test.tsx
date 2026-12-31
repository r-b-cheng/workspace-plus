import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DrawingLayer } from '@/features/canvas/components/drawing-layer';
import { boundingBox } from '@/features/canvas/scene-transform';
import { useCanvasStore } from '@/features/canvas/store/canvas-store';
import type { CanvasSceneElement, CanvasSceneTextElement } from '@/lib/types';

const viewport = { x: 0, y: 0, zoom: 1 };
vi.mock('@xyflow/react', async (importOriginal) => ({
  ...await importOriginal<typeof import('@xyflow/react')>(),
  useViewport: () => viewport,
  useStore: (select: (size: { width: number; height: number }) => number) => select({ width: 800, height: 600 }),
  useReactFlow: () => ({
    screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({
      x: (x - viewport.x) / viewport.zoom,
      y: (y - viewport.y) / viewport.zoom,
    }),
  }),
}));

const store = useCanvasStore.getState;
const label: CanvasSceneTextElement = {
  type: 'text', id: 't', x: 20, y: 100, text: '行一\n\nWi文', fontSize: 20, fontFamily: 'serif',
};

function mount(...elements: CanvasSceneElement[]) {
  useCanvasStore.setState({
    workspaceId: 'a', hydratedWorkspaceId: 'a', scene: { version: 2, elements },
  });
  return render(
    <div data-testid="workspace-canvas" className="workspace-canvas">
      <DrawingLayer onSelectElements={store().setSelectedElementIds} />
    </div>,
  );
}

function point(x: number, y: number) {
  return { clientX: viewport.x + x * viewport.zoom, clientY: viewport.y + y * viewport.zoom, button: 0 };
}

function clickElement(id: string, x: number, y: number) {
  const target = screen.getByTestId('canvas-drawing-element-' + id);
  fireEvent.pointerDown(target, point(x, y));
  fireEvent.pointerUp(target, point(x, y));
}

function editor() {
  return screen.getByRole<HTMLTextAreaElement>('textbox', { name: '编辑绘图文字' });
}

beforeEach(() => {
  localStorage.clear();
  Object.assign(viewport, { x: 0, y: 0, zoom: 1 });
  vi.stubGlobal('PointerEvent', MouseEvent);
  SVGElement.prototype.setPointerCapture = vi.fn();
  SVGElement.prototype.hasPointerCapture = () => false;
  // jsdom has no font engine. Distinct W/i advances catch fixed-width estimates.
  vi.stubGlobal('CanvasRenderingContext2D', class {});
  const context = {
    font: '',
    measureText(value: string) {
      const mono = this.font.includes('monospace');
      const em = Array.from(value).reduce((sum, ch) => sum + (mono ? 0.6 : ch === 'i' ? 0.2 : 1), 0);
      return { width: em * parseFloat(this.font) };
    },
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as CanvasRenderingContext2D);
});

afterEach(() => {
  act(() => store().reset());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(SVGElement.prototype, 'setPointerCapture');
  Reflect.deleteProperty(SVGElement.prototype, 'hasPointerCapture');
});

describe('绘图文字编辑', () => {
  it('新文字默认以手写体和中文回退编辑，保存后仍可切换传统字体', () => {
    mount();
    act(() => store().setDrawingTool('text'));
    const svg = screen.getByTestId('canvas-drawing-layer');
    fireEvent.pointerDown(svg, point(50, 70));
    fireEvent.pointerUp(svg, point(50, 70));
    const family = editor().style.fontFamily;
    expect(family).toMatch(/Shantell Sans.*KaiTi.*system-ui/);
    fireEvent.change(editor(), { target: { value: 'hello\n手写笔记' } });
    fireEvent.keyDown(editor(), { key: 'Escape' });
    expect(store().scene.elements[0]).toMatchObject({ fontFamily: 'hand', fontSize: 20, color: '#1e1e1e' });
    expect(svg.querySelector('text')?.getAttribute('font-family')).toContain('Shantell Sans');
    const picker = screen.getByLabelText('字体');
    expect(picker).toHaveValue('hand');
    fireEvent.change(picker, { target: { value: 'sans' } });
    expect(svg.querySelector('text')?.getAttribute('font-family')).not.toContain('Shantell Sans');
  });

  it('单击只选中，平移缩放后 Enter 仍定位到原行和字符；编辑隔离快捷键，Esc 保存空白', async () => {
    const user = userEvent.setup();
    Object.assign(viewport, { x: 174, y: -14, zoom: 0.35 });
    mount(label);
    expect(boundingBox(label)).toEqual({ x: 20, y: 100, width: 44, height: 78 });
    clickElement('t', 40, 165);
    expect(store().selectedElementIds).toEqual(['t']);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByLabelText('线宽')).toBeNull();
    expect(screen.queryByLabelText('填充色')).toBeNull();
    Object.assign(viewport, { x: -20, y: 10, zoom: 2 });
    await user.keyboard('{Enter}');
    expect(editor()).toHaveFocus();
    expect(editor().selectionStart).toBe('行一\n\nW'.length);
    expect(editor()).toHaveStyle({ left: '20px', top: '210px', transform: 'scale(2)' });
    fireEvent.keyDown(editor(), { key: 'Escape', isComposing: true });
    expect(editor()).toHaveFocus();
    await user.keyboard('{ArrowLeft}{Enter} a {Escape}');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(store().scene.elements).toEqual([{ ...label, text: '行一\n\n\n a Wi文' }]);
    expect(store().dirty).toBe(true);
    expect(screen.getByTestId('canvas-drawing-element-t').querySelectorAll('tspan')).toHaveLength(4);
  });

  it('双击使用新坐标、等宽字号及完整字素边界，失焦保留内容；键盘选择从末尾开始', async () => {
    const user = userEvent.setup();
    Object.assign(viewport, { x: 83, y: -50, zoom: 2 });
    mount({ ...label, text: 'a\n😀b', fontFamily: 'mono', fontSize: 40 });
    clickElement('t', 20, 116);
    fireEvent.doubleClick(screen.getByTestId('canvas-drawing-element-t'), point(44, 171));
    expect(editor().selectionStart).toBe('a\n😀'.length);
    await user.keyboard('x');
    act(() => editor().blur());
    expect(store().scene.elements[0]).toMatchObject({ text: 'a\n😀xb' });
    act(() => store().setSelectedElementIds([]));
    act(() => screen.getByTestId('canvas-drawing-element-t').focus());
    await user.keyboard('{Enter}');
    expect(editor().selectionStart).toBe('a\n😀xb'.length);
  });

  it('文字拖动移动对象，未触发编辑', () => {
    mount(label);
    const target = screen.getByTestId('canvas-drawing-element-t');
    fireEvent.pointerDown(target, point(30, 110));
    fireEvent.pointerMove(window, point(60, 150));
    fireEvent.pointerUp(window, point(60, 150));
    expect(store().scene.elements).toEqual([{ ...label, x: 50, y: 140 }]);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('清空再输入保留文字层级，清空后直接完成才移除文字', () => {
    const cover = { type: 'rect', id: 'cover', x: 20, y: 100, width: 10, height: 10 } as const;
    mount(label, cover);
    clickElement('t', 40, 120);
    fireEvent.keyDown(window, { key: 'Enter' });
    fireEvent.change(editor(), { target: { value: '' } });
    fireEvent.change(editor(), { target: { value: '替换' } });
    fireEvent.keyDown(editor(), { key: 'Escape' });
    expect(store().scene.elements).toEqual([{ ...label, text: '替换' }, cover]);
    fireEvent.keyDown(window, { key: 'Enter' });
    fireEvent.change(editor(), { target: { value: '' } });
    fireEvent.keyDown(editor(), { key: 'Escape' });
    expect(store().scene.elements).toEqual([cover]);
  });

  it('没有 SVG 布局信息时按反向行宽定位希伯来语', () => {
    mount({ ...label, text: 'אבג' });
    clickElement('t', 21, 110);
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(editor().selectionStart).toBe(3);
  });

  it('靠近右下角的编辑框限制在缩放后的可见区域内，保存仍沿用原坐标', () => {
    viewport.zoom = 2;
    mount({ ...label, x: 390, y: 295 });
    fireEvent.doubleClick(screen.getByTestId('canvas-drawing-element-t'), point(391, 296));
    fireEvent.change(editor(), { target: { value: '很长的一行文字\n第二行\n第三行' } });
    expect(editor()).toHaveStyle({ top: '544px', left: '636px', width: '80px', height: '26px', transform: 'scale(2)' });
    fireEvent.keyDown(editor(), { key: 'Escape' });
    expect(store().scene.elements[0]).toMatchObject({ x: 390, y: 295, text: '很长的一行文字\n第二行\n第三行' });
  });

  it('更换选区丢弃旧命中，空行点击定位行首，点击其他对象会结束编辑', () => {
    mount({ ...label, text: '首行\r\n\r\n尾行' }, { ...label, id: 'other', x: 100 });
    clickElement('t', 30, 139);
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(editor().selectionStart).toBe('首行\n'.length);
    fireEvent.change(editor(), { target: { value: '首行\n插入\n尾行' } });
    clickElement('other', 120, 110);
    expect(store().selectedElementIds).toEqual(['other']);
    expect(screen.queryByRole('textbox')).toBeNull();
    act(() => store().setSelectedElementIds(['t']));
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(editor().selectionStart).toBe('首行\n插入\n尾行'.length);
  });
});

describe('选区属性', () => {
  it('跨类型多选只提供公共颜色，保留各自线宽和字体', () => {
    const line = { type: 'line', id: 'l', x1: 0, y1: 0, x2: 50, y2: 20, strokeWidth: 5 } as const;
    mount(label, line);
    act(() => store().setSelectedElementIds(['l', 't']));
    expect(screen.queryByLabelText('线宽')).toBeNull();
    expect(screen.queryByLabelText('字体')).toBeNull();
    fireEvent.change(screen.getByLabelText('颜色'), { target: { value: '#345678' } });
    expect(store().scene.elements).toEqual([{ ...label, color: '#345678' }, { ...line, color: '#345678' }]);
  });

  it('仅修改所选对象，形状继承线宽和填充，清空填充不影响线条', () => {
    const box = { type: 'rect', id: 'r', x: 1, y: 1, width: 80, height: 60 } as const;
    mount(box, { type: 'line', id: 'l', x1: 0, y1: 0, x2: 60, y2: 80 });
    clickElement('r', 12, 20);
    expect(screen.queryByLabelText('字体')).toBeNull();
    fireEvent.change(screen.getByLabelText('描边色'), { target: { value: '#447700' } });
    fireEvent.change(screen.getByLabelText('线宽'), { target: { value: '6' } });
    fireEvent.change(screen.getByLabelText('填充色'), { target: { value: '#eeccbb' } });
    const style = { color: '#447700', strokeWidth: 6, fill: '#eeccbb' };
    expect(store().scene.elements[0]).toEqual({ ...box, ...style });
    expect(store().scene.elements[1]).not.toHaveProperty('color');
    clickElement('l', 20, 20);
    expect(screen.queryByLabelText('填充色')).toBeNull();
    act(() => store().setDrawingTool('ellipse'));
    const svg = screen.getByTestId('canvas-drawing-layer');
    fireEvent.pointerDown(svg, point(0, 0));
    fireEvent.pointerMove(svg, point(40, 20));
    fireEvent.pointerUp(svg, point(40, 20));
    const shape = store().scene.elements[2];
    expect(shape).toMatchObject({ type: 'ellipse', ...style });
    act(() => store().setDrawingTool('select'));
    clickElement(shape.id, 18, 10);
    fireEvent.click(screen.getByLabelText('无填充'));
    expect(store().scene.elements[2]).toMatchObject({ fill: null, strokeWidth: 6 });
    expect(store().scene.elements[0]).toEqual({ ...box, ...style });
  });

  it('更改字体和字号后重新挂载，文字工具沿用设置，切换任务前编辑已写入场景', () => {
    const view = mount(label);
    clickElement('t', 35, 101);
    fireEvent.change(screen.getByLabelText('字体'), { target: { value: 'mono' } });
    fireEvent.change(screen.getByLabelText('字号'), { target: { value: '32' } });
    fireEvent.change(screen.getByLabelText('文字颜色'), { target: { value: '#880044' } });
    const style = { fontFamily: 'mono', fontSize: 32, color: '#880044' };
    expect(store().scene.elements[0]).toEqual({ ...label, ...style });
    view.unmount();
    const next = mount();
    act(() => store().setDrawingTool('text'));
    const svg = screen.getByTestId('canvas-drawing-layer');
    fireEvent.pointerDown(svg, point(50, 70));
    fireEvent.pointerUp(svg, point(50, 70));
    expect(editor().style.fontFamily).toContain('monospace');
    fireEvent.change(editor(), { target: { value: '  第一行\n\n  ' } });
    next.unmount();
    expect(store().scene.elements).toEqual([
      { id: expect.any(String), x: 50, y: 70, text: '  第一行\n\n  ', type: 'text', ...style },
    ]);
  });
});
