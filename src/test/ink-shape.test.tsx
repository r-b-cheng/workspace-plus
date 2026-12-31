import { getStroke } from 'perfect-freehand';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

import { InkShape } from '@/features/canvas/components/ink-shape';
import { prepareExport } from '@/features/canvas/excalidraw/export';
import { prepareImport } from '@/features/canvas/excalidraw/import';
import { normalizeCanvasScene } from '@/features/canvas/scene';
import { boundingBox, moveElement, resizeElement } from '@/features/canvas/scene-transform';

vi.mock('perfect-freehand', { spy: true });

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
