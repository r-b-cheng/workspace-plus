import { getStroke } from 'perfect-freehand';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

import { InkShape, planPenOutlines } from '@/features/canvas/components/ink-shape';
import { prepareExport } from '@/features/canvas/excalidraw/export';
import { prepareImport } from '@/features/canvas/excalidraw/import';
import { normalizeCanvasScene } from '@/features/canvas/scene';
import { boundingBox, moveElement, resizeElement } from '@/features/canvas/scene-transform';
import type { CanvasScenePathElement } from '@/lib/types';

vi.mock('perfect-freehand', { spy: true });

beforeEach(() => {
  vi.clearAllMocks();
});

it('将两万点拆成 250 条急转笔迹仍在轮廓计算前降级，保留普通笔迹的收锋', () => {
  const strokes = Array.from({ length: 250 }, (_, y): CanvasScenePathElement => ({
    id: String(y), type: 'path', strokeWidth: 2,
    points: Array.from({ length: 80 }, (_, i) => [i, y + (i % 2) * 10]),
  }));
  const { limits, previewLimit } = planPenOutlines(strokes);
  expect(limits.size).toBe(0);
  const svg = renderToStaticMarkup(
    <svg>{strokes.map(pen => <InkShape key={pen.id} element={pen} color="#111" />)}</svg>,
  );
  expect(getStroke).not.toHaveBeenCalled();
  expect(svg.length).toBeLessThan(250000);
  const normal: CanvasScenePathElement = { type: 'path', id: 'normal', points: [[0, 0], [8, 5], [16, 6]] };
  const limit = previewLimit(normal);
  expect(limit).toBeGreaterThan(0);
  expect(planPenOutlines([...strokes, normal]).limits.get(normal)).toBe(limit);
  const path = renderToStaticMarkup(<InkShape element={normal} color="#111" outlineLimit={limit} />);
  expect(path).toMatch(/ Q.*Z/);
  expect(getStroke).toHaveBeenCalledWith(normal.points, expect.objectContaining({ end: { taper: 5 } }));
});

it('一万条两点笔迹共用场景上限，修改其他元素时复用已有笔迹估算', () => {
  const strokes = Array.from({ length: 10000 }, (_, i): CanvasScenePathElement => ({
    type: 'path', id: String(i), points: [[0, i], [50, i]],
  }));
  const points = strokes[0].points;
  const readPoints = vi.fn(() => points);
  Object.defineProperty(strokes[0], 'points', { get: readPoints });
  const { limits, previewLimit } = planPenOutlines(strokes);
  expect(limits.size).toBeGreaterThan(0);
  expect(limits.size).toBeLessThan(1000);
  expect([...limits.values()].reduce((sum, n) => sum + n, 0)).toBeLessThanOrEqual(32768);
  expect(previewLimit(strokes.at(-1)!)).toBe(0);
  expect(readPoints).toHaveBeenCalledTimes(1);
  planPenOutlines([strokes[0], moveElement(strokes[1], 5, 5), ...strokes.slice(2)]);
  expect(readPoints).toHaveBeenCalledTimes(1);
});

it.each([20000, 256])('跳过 %i 点连续急转的笔压计算，保留采样、移动和文件往返', (count) => {
  const points = Array.from({ length: count }, (_, i) => [i, (i % 2) * 10]);
  const element = {
    type: 'freedraw', id: 'pen', x: 0, y: 0, width: count - 1, height: 10,
    strokeWidth: 2, strokeColor: '#111', points,
  };
  const imported = prepareImport(JSON.stringify({
    type: 'excalidraw', version: 2, elements: [element], files: {}, appState: {},
  }));
  const [pen] = imported.elements;
  if (pen.type !== 'path') throw new Error('笔迹导入失败');
  const svg = renderToStaticMarkup(<InkShape element={pen} color="#111" />);
  expect(getStroke).not.toHaveBeenCalled();
  expect(svg).toContain('M0 0L1 10');
  expect(svg).toContain(`L${count - 1} 10`);
  expect(svg.length).toBeLessThan(count * 10 + 300);
  const moved = moveElement(pen, 10, 20);
  const [exported] = JSON.parse(prepareExport([moved]).json).elements;
  expect([exported.x, exported.y]).toEqual([10, 20]);
  expect(exported.points).toEqual(points);
});

it('极端坐标降级绘制，选框和缩放保持有限，保留原始场景坐标', () => {
  const points = [[-1e308, 0], [0, 10], [1e308, 0]];
  const [pen] = normalizeCanvasScene({ elements: [{ id: 'pen', type: 'path', points }] }).elements;
  if (pen.type !== 'path') throw new Error('笔迹读取失败');
  const svg = renderToStaticMarkup(<InkShape element={pen} color="#111" />);
  expect(getStroke).not.toHaveBeenCalled();
  expect(svg).not.toMatch(/NaN|Infinity|e\+308/);
  expect(Object.values(boundingBox(pen)).every(Number.isFinite)).toBe(true);
  expect(resizeElement(pen, 'se', { x: 4e9, y: 30 })).toEqual(pen);
  expect(pen.points).toEqual(points);
});
