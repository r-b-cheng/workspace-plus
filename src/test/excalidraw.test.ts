import { describe, expect, it } from 'vitest';

import { prepareExport } from '@/features/canvas/excalidraw/export';
import { prepareImport } from '@/features/canvas/excalidraw/import';
import type { Drawing } from '@/features/canvas/excalidraw/shared';
import { normalizeCanvasScene } from '@/features/canvas/scene';
import { boundingBox } from '@/features/canvas/scene-transform';

const style = { color: '#176bff', strokeWidth: 3 };
const shape = { x: -40, y: 10, width: 60, height: 30, ...style };
const line = { x1: 20, y1: 25, x2: -100, y2: 25, ...style };
const drawings = [
  { type: 'arrow', id: 'a', ...line, startBinding: { elementId: 'r', x: 1, y: 0.5 },
    endBinding: { elementId: 'e', x: 0, y: 0.5 } },
  { type: 'rect', id: 'r', ...shape, fill: '#ffd400' },
  { type: 'ellipse', id: 'e', ...shape, x: -100, fill: null },
  { type: 'line', id: 'l', ...line, y2: -20 },
  { type: 'path', id: 'p', ...style, points: [[-50, 30], [-61, -5], [3, 4]] },
  { type: 'text', id: 't', text: 'Hello\n世界', x: 10, y: 20, fontSize: 24, fontFamily: 'mono', color: '#483d8b' },
] satisfies [Drawing, ...Drawing[]];

const box = { type: 'rectangle', id: 'r', ...shape, strokeColor: '#111111' };
function file(elements: unknown[], files = {}) {
  return JSON.stringify({ type: 'excalidraw', version: 2, elements, files, appState: {} });
}

describe('Excalidraw v2 文件交换', () => {
  it('六类绘图保持编辑属性，负方向点、前向绑定和反向引用随新 ID 一起转换', () => {
    const exported = prepareExport(drawings);
    expect(exported.issues).toEqual([]);
    const scene = JSON.parse(exported.json);
    expect(scene).toMatchObject({ type: 'excalidraw', version: 2, appState: {}, files: {} });
    const [arrow, rect, ellipse, line, path, text] = scene.elements;
    expect(arrow).toMatchObject({ roughness: 1, endArrowhead: 'arrow' });
    expect(rect).toMatchObject({ roughness: 1, roundness: { type: 3 } });
    expect(ellipse.roughness).toBe(1);
    expect(arrow.startBinding).toMatchObject({ elementId: rect.id, fixedPoint: [1, 0.5] });
    expect(arrow.endBinding.elementId).toBe(ellipse.id);
    expect(rect.boundElements).toEqual([{ id: arrow.id, type: 'arrow' }]);
    expect(line.points).toEqual([[0, 0], [-120, -45]]);
    expect(path).toMatchObject({ type: 'freedraw', points: [[0, 0], [-11, -35], [53, -26]] });
    expect(text).toMatchObject({ fontFamily: 3, originalText: 'Hello\n世界' });

    const imported = prepareImport(exported.json);
    expect(imported.issues).toEqual([]);
    expect(normalizeCanvasScene(imported).elements).toEqual(imported.elements);
    const ids = imported.elements.map(e => e.id);
    expect(new Set([...ids, ...scene.elements.map((e: Drawing) => e.id)]).size).toBe(12);
    expect(imported.elements).toEqual(drawings.map((e, i) => ({
      ...e, id: ids[i], ...(i === 0 && {
        startBinding: { elementId: ids[1], x: 1, y: 0.5 },
        endBinding: { elementId: ids[2], x: 0, y: 0.5 },
      }),
    })));
  });

  it.each([1, 5])('字体 %i 的 20 行手写文字保持可编辑，导入导出均提示行距近似', (fontFamily) => {
    const text = Array(20).fill('Hello 世界').join('\n');
    const imported = prepareImport(file([{
      ...box, type: 'text', text, fontFamily, fontSize: 20, lineHeight: 1.25, height: 500,
    }]));
    expect(imported.issues.join()).toMatch(/手写字体.*Shantell Sans.*行距近似.*高度/);
    const [hand] = normalizeCanvasScene(imported).elements;
    expect(hand).toMatchObject({ type: 'text', fontFamily: 'hand', text, fontSize: 20 });
    expect(boundingBox(hand).height).toBe(520);
    const exported = prepareExport([hand]);
    expect(exported.issues.join()).toMatch(/手写字体.*Excalifont.*行距近似.*高度/);
    const [label] = JSON.parse(exported.json).elements;
    expect(label).toMatchObject({ fontFamily: 5, lineHeight: 1.25, height: 500, originalText: text });
    const [reimported] = prepareImport(exported.json).elements;
    expect(reimported).toEqual({ ...hand, id: reimported.id });
  });

  it('报告旧绑定近似、悬挂绑定和特殊样式，保留可编辑部分', () => {
    const { elements, issues } = prepareImport(file([
      { ...box, link: 'https://example.invalid', locked: true, fillStyle: 'hachure', backgroundColor: '#fff',
        roughness: 2, groupIds: ['g'], strokeStyle: 'dotted', opacity: 60, roundness: { type: 1 } },
      { ...box, id: 'a', type: 'arrow', points: [[60, 15], [100, 15]], endArrowhead: 'triangle',
        startBinding: { elementId: 'r', focus: 0, gap: 1 }, endBinding: { elementId: 'deleted' } },
      { ...box, id: 'deleted', isDeleted: true },
      { ...box, type: 'line', id: 'curve', points: [[0, 0], [2, 2], [50, 0]] },
      { ...box, id: 'turned', angle: 0.2 },
      { type: 'diamond', id: 'diamond' },
    ]));
    expect(elements).toHaveLength(2);
    expect(elements[1]).toMatchObject({ type: 'arrow', startBinding: { elementId: elements[0].id, x: 1, y: 0.5 } });
    expect(elements[1]).not.toHaveProperty('endBinding');
    for (const issue of ['链接', '锁定', '纹理', '抖动', '分组', '点线', '透明度', '圆角', '单箭头',
      '近似', '目标无效', '多段线', '旋转', 'diamond']) expect(issues.join()).toContain(issue);
    expect(JSON.stringify(elements)).not.toContain('https:');
  });

  it('拒绝不完整的文件、未知版本和歧义 ID，过滤远程画笔和无效点', () => {
    expect(() => prepareImport('{')).toThrow(/JSON/);
    expect(() => prepareImport('{"type":"excalidraw","version":2,"elements":[]}')).toThrow(/v2/);
    expect(() => prepareImport(file([]).replace('"version":2', '"version":3'))).toThrow(/v2/);
    expect(() => prepareImport(file([box, box]))).toThrow(/重复/);
    const result = prepareImport(file([
      { ...box, strokeColor: 'url(https://example.invalid/p)' },
      { ...box, id: 'p', type: 'freedraw', points: [[1, 2], [null, 3], [4, 5]] },
      { ...box, id: 'huge', x: 1e80 },
    ]));
    expect(result.elements).toHaveLength(0);
    expect(result.issues.join()).toContain('（3）');
  });

  it('区分本地、外链和缺失图片，禁止把任务内容或悬空引用写进文件', () => {
    const images = ['valid', 'external', 'missing', 'toString'].map(id => ({ type: 'image', id, fileId: id }));
    const { issues, elements } = prepareImport(file(images, {
      valid: { id: 'valid', mimeType: 'image/png', dataURL: 'data:image/png;base64,AAAA' },
      external: { id: 'external', mimeType: 'image/png', dataURL: 'https://example.invalid/image' },
    }));
    expect(elements).toHaveLength(0);
    expect(issues.join()).toContain('图片（3）');
    expect(issues.join()).toContain('嵌入图片（1）');
    const card = { nodeType: 'image', assetId: 'private-url' } as const;
    const exported = prepareExport([drawings[0], { ...drawings[5], fontFamily: 'serif' }], [card, { nodeType: 'sticky' }], 2);
    for (const issue of ['图片卡片', '任务卡片', '连线', '解除目标', '衬线字体']) expect(exported.issues.join()).toContain(issue);
    expect(exported.json).not.toContain('private-url');
    expect(JSON.parse(exported.json).elements[0].startBinding).toBeNull();
    expect(prepareImport(exported.json).elements[1]).toMatchObject({ type: 'text', fontFamily: 'serif' });
  });
});
