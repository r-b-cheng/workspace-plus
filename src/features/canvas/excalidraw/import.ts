import { translate, type Message } from '@/lib/i18n';
import { cryptoRandomId } from '../persist';
import {
  checkSize, coordinate, isPoint, Issues, literalColor, MAX_FILE_BYTES, validSize,
  type Anchor, type Drawing, type Point,
} from './shared';

type Fields = Record<string, unknown>;

const unsupportedKinds = new Map<string, Message>([
  ['diamond', '菱形 diamond'], ['frame', '框架'], ['magicframe', '魔法框架'],
  ['embeddable', '嵌入内容'], ['iframe', '嵌入网页'],
]);

function record(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function reportStyles(item: Fields, issues: Issues) {
  if (item.locked) issues.add(translate('解除锁定'));
  if (item.link) issues.add(translate('移除链接'));
  if (item.frameId) issues.add(translate('脱离框架'));
  if (item.containerId) issues.add(translate('容器文字转为独立文字'));
  if (item.groupIds && (!Array.isArray(item.groupIds) || item.groupIds.length)) issues.add(translate('解除分组'));
  if (item.opacity != null && item.opacity !== 100) issues.add(translate('透明度改为不透明'));
  if (item.strokeStyle && item.strokeStyle !== 'solid') issues.add(translate('虚线或点线改为实线'));
  if (item.type !== 'text' && item.type !== 'freedraw' && item.roughness != null && item.roughness !== 1) {
    issues.add(translate('使用白板默认手绘抖动'));
  }
  if (item.type === 'rectangle') {
    if (!record(item.roundness) || item.roundness.type !== 3 || item.roundness.value != null) {
      issues.add(translate('矩形改用自适应圆角'));
    }
  } else if (item.roundness || item.strokeSharpness === 'round') {
    issues.add(translate('移除曲线效果'));
  }
  if (item.backgroundColor && item.backgroundColor !== 'transparent') {
    if (item.type !== 'rectangle' && item.type !== 'ellipse') issues.add(translate('移除非图形填充'));
    else if (item.fillStyle !== 'solid') issues.add(translate('纹理填充改为纯色'));
  }
  if (item.customData != null && (!serifMarker(item) || Object.keys(item.customData).length !== 1)) {
    issues.add(translate('移除自定义数据'));
  }
}

function serifMarker(item: Fields) {
  return item.type === 'text' && item.fontFamily === 2 &&
    record(item.customData) && item.customData.workspacePlusFont === 'serif';
}

function readText(item: Fields, issues: Issues) {
  if (item.textAlign && item.textAlign !== 'left') issues.add(translate('文字改为左对齐'));
  if (item.verticalAlign && item.verticalAlign !== 'top') issues.add(translate('文字改为顶部对齐'));
  if (item.autoResize === false || (item.originalText != null && item.originalText !== item.text)) {
    issues.add(translate('移除自动换行，保留原文'));
  }
  // Virgil and Excalifont both map to the bundled handwriting face.
  const hand = item.fontFamily === 1 || item.fontFamily === 5;
  if (!hand && item.fontFamily !== 2 && item.fontFamily !== 3) issues.add(translate('特殊字体改用系统无衬线字体'));
  const lineHeight = hand ? 1.25 : item.fontFamily === 3 ? 1.2 : 1.15;
  if (item.lineHeight != null && item.lineHeight !== lineHeight) {
    issues.add(translate('使用默认行距'));
  }
  const fontFamily = hand ? 'hand' : item.fontFamily === 3 ? 'mono' : serifMarker(item) ? 'serif' : 'sans';
  const text = item.originalText ?? item.text;
  if (typeof item.text !== 'string' || typeof text !== 'string' || !text.trim() || !validSize(item.fontSize)) return null;
  if (hand) issues.add(translate('手写字体改用 Shantell Sans，字形和行距近似，多行文字高度可能变化'));
  return { type: 'text', fontFamily, fontSize: item.fontSize, text } as const;
}

function convert(item: Fields, issues: Issues): Drawing | null {
  const { type, x, y, width, height, strokeColor: color, strokeWidth } = item;
  if (!coordinate(x) || !coordinate(y) || !coordinate(width) || !coordinate(height) ||
      width < 0 || height < 0 || !literalColor(color)) return null;
  const id = cryptoRandomId();
  reportStyles(item, issues);
  if (type === 'text') {
    const text = readText(item, issues);
    return text && { id, x, y, color, ...text };
  }
  if (!validSize(strokeWidth)) return null;
  if (type === 'rectangle' || type === 'ellipse') {
    const fill = item.backgroundColor ?? 'transparent';
    if (!literalColor(fill) || !width || !height) return null;
    return { id, type: type === 'rectangle' ? 'rect' : 'ellipse', x, y, width, height,
      color, strokeWidth, fill: fill === 'transparent' ? null : fill };
  }
  const points = item.points;
  if (!Array.isArray(points) || points.length < 2 || !points.every(isPoint)) return null;
  const absolute = points.map(([dx, dy]): Point => [x + dx, y + dy]);
  if (!absolute.every(isPoint)) return null;
  if (type === 'freedraw') {
    if (item.simulatePressure === false || (Array.isArray(item.pressures) && item.pressures.length)) {
      issues.add(translate('移除笔压变化'));
    }
    return { id, type: 'path', color, strokeWidth, points: absolute };
  }
  if (type !== 'line' && type !== 'arrow') return null;
  if (item.startArrowhead || (type === 'line' ? item.endArrowhead : item.endArrowhead !== 'arrow')) {
    issues.add(type === 'arrow' ? translate('改为末端单箭头') : translate('移除直线端点装饰'));
  }
  if (type === 'line' && (item.startBinding || item.endBinding)) issues.add(translate('解除直线绑定'));
  const [[x1, y1], [x2, y2]] = absolute;
  return { id, type, color, strokeWidth, x1, y1, x2, y2 };
}

function readAnchor(raw: unknown, targets: Map<string, Drawing>, point: Point, issues: Issues): Anchor | undefined {
  if (raw == null) return;
  const target = record(raw) && typeof raw.elementId === 'string' && targets.get(raw.elementId);
  if (!target || (target.type !== 'rect' && target.type !== 'ellipse')) {
    issues.add(translate('解除目标无效或不支持的箭头绑定'));
    return;
  }
  if (isPoint(raw.fixedPoint) && raw.fixedPoint.every(v => v >= 0 && v <= 1) && raw.mode === 'inside') {
    return { elementId: target.id, x: raw.fixedPoint[0], y: raw.fixedPoint[1] };
  }
  // Legacy focus/gap and orbit anchors are direction dependent. Preserve the visible endpoint.
  issues.add(translate('旧版或动态箭头绑定按端点近似定位'));
  const clamp = (value: number) => Math.max(0, Math.min(value, 1));
  return { elementId: target.id, x: clamp((point[0] - target.x) / target.width),
    y: clamp((point[1] - target.y) / target.height) };
}

function imageIssue(files: Fields, id: string) {
  const file = id && Object.hasOwn(files, id) && files[id];
  if (!record(file) || file.id !== id || typeof file.mimeType !== 'string' ||
      !/^image\/(png|jpeg|webp|gif|svg\+xml|avif|bmp)$/.test(file.mimeType) ||
      typeof file.dataURL !== 'string' || !file.dataURL.startsWith(`data:${file.mimeType};base64,`) ||
      !/;base64,[a-zA-Z0-9+/]+={0,2}$/.test(file.dataURL)) {
    return translate('跳过引用缺失或数据无效的图片');
  }
  return translate('跳过嵌入图片');
}

export function prepareImport(json: string) {
  if (new Blob([json]).size > MAX_FILE_BYTES) throw new Error(translate('请选择 12 MB 以内的文件。'));
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error(translate('文件不是有效的 JSON。'));
  }
  if (!record(data) || data.type !== 'excalidraw' || data.version !== 2 ||
      !Array.isArray(data.elements) || !record(data.appState) || !record(data.files)) {
    throw new Error(translate('请选择结构完整的 Excalidraw v2 场景文件。'));
  }
  checkSize(data.elements.length);
  const issues = new Issues();
  const background = data.appState.viewBackgroundColor;
  if (background && background !== '#ffffff') issues.add(translate('忽略画布背景色'));
  const targets = new Map<string, Drawing>();
  const arrows = new Map<Extract<Drawing, { type: 'arrow' }>, Fields>();
  const seen = new Set<string>();
  const images = new Map<string, string>();
  let pointCount = 0;
  let textLength = 0;
  for (const item of data.elements) {
    if (!record(item) || typeof item.id !== 'string' || !item.id.trim() ||
        typeof item.type !== 'string' || (item.isDeleted != null && typeof item.isDeleted !== 'boolean')) {
      issues.add(translate('跳过格式无效的元素'));
      continue;
    }
    if (item.isDeleted) continue;
    if (seen.has(item.id)) throw new Error(translate('文件含重复元素 ID，无法安全解析绑定。'));
    seen.add(item.id);
    if (item.type === 'image') {
      const id = typeof item.fileId === 'string' ? item.fileId : '';
      const issue = images.get(id) ?? imageIssue(data.files, id);
      images.set(id, issue);
      issues.add(issue);
      continue;
    }
    if (!['rectangle', 'ellipse', 'line', 'arrow', 'freedraw', 'text'].includes(item.type)) {
      const kind = translate(unsupportedKinds.get(item.type) ?? '未知类型');
      issues.add(translate('跳过不支持的元素 · {value}', kind));
      continue;
    }
    if (item.angle != null && item.angle !== 0) {
      issues.add(translate('跳过旋转元素'));
      continue;
    }
    pointCount += Array.isArray(item.points) ? item.points.length : 0;
    if (item.type === 'text') {
      const text = item.originalText ?? item.text;
      if (typeof text === 'string') textLength += text.length;
    }
    checkSize(data.elements.length, pointCount, textLength);
    if ((item.type === 'line' || item.type === 'arrow') &&
        (item.elbowed || item.polygon || (Array.isArray(item.points) && item.points.length > 2))) {
      issues.add(translate('跳过多段线、多边形或折线箭头'));
      continue;
    }
    const drawing = convert(item, issues);
    if (!drawing) {
      issues.add(translate('跳过坐标、文字、颜色或尺寸无效的元素'));
      continue;
    }
    targets.set(item.id, drawing);
    if (drawing.type === 'arrow') arrows.set(drawing, item);
  }
  const unusedFiles = Object.keys(data.files).filter(id => !images.has(id));
  issues.add(translate('忽略未引用的附件'), unusedFiles.length);
  for (const [arrow, item] of arrows) {
    const start = readAnchor(item.startBinding, targets, [arrow.x1, arrow.y1], issues);
    const end = readAnchor(item.endBinding, targets, [arrow.x2, arrow.y2], issues);
    if (start) arrow.startBinding = start;
    if (end) arrow.endBinding = end;
  }
  return { elements: [...targets.values()], issues: issues.list() };
}
