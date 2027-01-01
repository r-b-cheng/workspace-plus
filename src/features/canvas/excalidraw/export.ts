import { translate } from '@/lib/i18n';
import type { CanvasNode } from '@/lib/types';
import { cryptoRandomId } from '../persist';
import { DEFAULT_SCENE_FONT_SIZE, DEFAULT_SCENE_STROKE_WIDTH, inkColor } from '../scene';
import { boundingBox, estimateTextSize } from '../scene-transform';
import {
  checkSize, coordinate, isPoint, Issues, literalColor, MAX_FILE_BYTES, validSize,
  type Anchor, type Drawing, type Point,
} from './shared';

type Reference = { type: 'arrow'; id: string };
type Target = { id: string; boundElements: Reference[] };

function binding(anchor: Anchor | undefined, arrowId: string, targets: Map<string, Target>, issues: Issues) {
  if (!anchor) return null;
  const target = targets.get(anchor.elementId);
  if (!target || ![anchor.x, anchor.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) {
    issues.add(translate('解除目标缺失或锚点无效的箭头绑定'));
    return null;
  }
  if (target.boundElements.at(-1)?.id !== arrowId) target.boundElements.push({ id: arrowId, type: 'arrow' });
  // Current files store a normalized fixed point. Older clients read focus/gap instead.
  return { elementId: target.id, mode: 'inside', fixedPoint: [anchor.x, anchor.y], focus: 0, gap: 0 };
}

function geometry(element: Drawing, issues: Issues) {
  const { type } = element;
  if (type === 'text') {
    const { x, y, fontFamily, text, fontSize = DEFAULT_SCENE_FONT_SIZE } = element;
    if (!coordinate(x) || !coordinate(y) || !validSize(fontSize) || !text.trim()) return null;
    const lineHeight = fontFamily === 'hand' ? 1.25 : fontFamily === 'mono' ? 1.2 : 1.15;
    const lines = text.split('\n');
    const { width } = estimateTextSize(text, fontSize, fontFamily);
    const height = fontSize * lines.length * lineHeight;
    if (!coordinate(width) || !coordinate(height)) return null;
    if (fontFamily === 'hand') issues.add(translate('手写字体改用 Excalifont，字形和行距近似，多行文字高度可能变化'));
    if (fontFamily === 'serif') issues.add(translate('衬线字体在 Excalidraw 中使用 Helvetica，保留回导标记'));
    return {
      type, x, y, width, height, text, originalText: text, fontSize, lineHeight,
      fontFamily: fontFamily === 'hand' ? 5 : fontFamily === 'mono' ? 3 : 2,
      customData: fontFamily === 'serif' ? { workspacePlusFont: 'serif' } : undefined,
      containerId: null, textAlign: 'left', verticalAlign: 'top', autoResize: true,
    };
  }
  const { width, height } = boundingBox(element);
  if (!coordinate(width) || !coordinate(height) || (!width && !height)) return null;
  if (type === 'rect' || type === 'ellipse') {
    const { x, y, fill } = element;
    if (!coordinate(x) || !coordinate(y) || width <= 0 || height <= 0 || (fill != null && !literalColor(fill))) return null;
    return { type: type === 'rect' ? 'rectangle' : 'ellipse', x, y, width, height, backgroundColor: fill ?? 'transparent' };
  }
  if (type === 'path') {
    if (element.points.length < 2 || !element.points.every(isPoint)) return null;
    const [x, y] = element.points[0];
    return {
      type: 'freedraw', x, y, width, height, lastCommittedPoint: null, pressures: [], simulatePressure: true,
      points: element.points.map(([px, py]): Point => [px - x, py - y]),
    };
  }
  const { x1, y1, x2, y2 } = element;
  if (![x1, y1, x2, y2].every(coordinate)) return null;
  return {
    type, x: x1, y: y1, width, height, points: [[0, 0], [x2 - x1, y2 - y1]],
    lastCommittedPoint: null, startArrowhead: null, endArrowhead: type === 'arrow' ? 'arrow' : null,
    elbowed: false, startBinding: null, endBinding: null,
  };
}

// The exchange boundary accepts drawing data and card kinds only, never card contents or asset URLs.
export function prepareExport(drawings: Drawing[], nodes: Pick<CanvasNode, 'nodeType'>[] = [], edgeCount = 0) {
  checkSize(drawings.length);
  const issues = new Issues();
  const images = nodes.filter(node => node.nodeType === 'image' || node.nodeType === 'screenshot').length;
  issues.add(translate('跳过图片卡片'), images);
  issues.add(translate('跳过资源、便签等任务卡片'), nodes.length - images);
  issues.add(translate('跳过任务卡片连线'), edgeCount);
  const targets = new Map<string, Target>();
  const seen = new Set<string>();
  const elements = [];
  const arrows = [];
  let pointCount = 0;
  let textLength = 0;
  for (const drawing of drawings) {
    if (seen.has(drawing.id)) throw new Error(translate('画布含重复元素 ID，无法安全导出。'));
    seen.add(drawing.id);
    if (drawing.type === 'path') pointCount += drawing.points.length;
    else if (drawing.type === 'line' || drawing.type === 'arrow') pointCount += 2;
    if (drawing.type === 'text') textLength += drawing.text.length;
    checkSize(drawings.length, pointCount, textLength);
    const strokeColor = inkColor(drawing);
    const strokeWidth = drawing.type === 'text' ? 1 : drawing.strokeWidth ?? DEFAULT_SCENE_STROKE_WIDTH;
    const shape = geometry(drawing, issues);
    if (!shape || !literalColor(strokeColor) || !validSize(strokeWidth)) {
      issues.add(translate('跳过颜色、文字或尺寸无效的元素'));
      continue;
    }
    const element = {
      id: cryptoRandomId(), strokeColor, strokeWidth, backgroundColor: 'transparent',
      strokeStyle: 'solid', fillStyle: 'solid', opacity: 100, angle: 0,
      roughness: drawing.type === 'text' || drawing.type === 'path' ? 0 : 1,
      roundness: drawing.type === 'rect' ? { type: 3 } : null,
      groupIds: [], frameId: null, index: null, seed: 1, version: 1, versionNonce: 0, updated: Date.now(),
      isDeleted: false, link: null, locked: false, boundElements: [] as Reference[], ...shape,
    };
    elements.push(element);
    if (drawing.type === 'rect' || drawing.type === 'ellipse') targets.set(drawing.id, element);
    if (drawing.type === 'arrow') arrows.push({ drawing, element });
  }
  for (const { drawing, element } of arrows) {
    Object.assign(element, {
      startBinding: binding(drawing.startBinding, element.id, targets, issues),
      endBinding: binding(drawing.endBinding, element.id, targets, issues),
    });
  }
  const json = JSON.stringify({
    type: 'excalidraw', version: 2, source: 'https://github.com/r-b-cheng/workspace-plus',
    elements, appState: { viewBackgroundColor: '#ffffff' }, files: {},
  });
  if (new Blob([json]).size > MAX_FILE_BYTES) throw new Error(translate('导出文件超过 12 MB，请减少绘图内容。'));
  return { json, count: elements.length, issues: issues.list() };
}
