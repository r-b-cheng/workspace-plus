import { findClusterBreak } from '@codemirror/state';

import type { CanvasFontFamily, CanvasSceneTextElement } from '@/lib/types';
import { DEFAULT_SCENE_FONT_SIZE } from './scene';

const FONT_STACKS: Record<CanvasFontFamily, string> = {
  hand: '"Shantell Sans", "Kaiti SC", STKaiti, KaiTi, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
  sans: 'system-ui, "PingFang SC", sans-serif',
  serif: 'ui-serif, Georgia, "Songti SC", serif',
  mono: 'ui-monospace, Menlo, Consolas, monospace',
};

let context: CanvasRenderingContext2D | null = null;

// SVG, selection bounds, click hit-testing and the editor share world units.
export function drawingTextLayout({ text, fontSize = DEFAULT_SCENE_FONT_SIZE, fontFamily = 'sans' }:
  Pick<CanvasSceneTextElement, 'text' | 'fontSize' | 'fontFamily'>) {
  const family = FONT_STACKS[fontFamily] ?? FONT_STACKS.sans;
  const lineHeight = Math.ceil(fontSize * 1.3);
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (!context && typeof CanvasRenderingContext2D !== 'undefined') {
    context = document.createElement('canvas').getContext('2d');
  }
  const font = `${fontSize}px ${family}`;
  function measure(value: string) {
    if (!context) return Array.from(value).length * fontSize * 0.6;
    if (context.font !== font) context.font = font;
    return context.measureText(value).width;
  }
  const width = lines.reduce((max, line) => Math.max(max, measure(line)), fontSize);
  return { fontSize, family, lineHeight, lines, width, height: lineHeight * lines.length, measure };
}

const segmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

function graphemeOffsets(line: string): number[] {
  if (segmenter) return Array.from(segmenter.segment(line), ({ index }) => index);
  // Older WebViews can still use the same cluster boundaries as our Markdown editor.
  const offsets = [];
  for (let index = 0; index < line.length; index = findClusterBreak(line, index)) {
    offsets.push(index);
  }
  return offsets;
}

const rtl = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/u;

// WebKit's SVG getStartPositionOfChar reports logical order even for RTL.
// DOM ranges give the painted bounds in screen coordinates for each cluster.
function visualCaret(span: SVGTSpanElement, offsets: number[], x: number): number | undefined {
  const text = span.firstChild;
  const matrix = span.getScreenCTM?.();
  if (!(text instanceof Text) || !matrix || text.length !== offsets.at(-1)) return;
  const screenX = matrix.a * x + matrix.e;
  const range = document.createRange();
  const bounds = (index: number) => {
    range.setStart(text, offsets[index]);
    range.setEnd(text, offsets[index + 1]);
    return range.getBoundingClientRect();
  };
  let distance = Infinity;
  let hit = -1;
  for (let i = 0; i + 1 < offsets.length; i++) {
    const { left, right } = bounds(i);
    if (right <= left) continue;
    const gap = Math.max(left - screenX, screenX - right, 0);
    if (gap < distance) {
      distance = gap;
      hit = i;
      if (!gap) break;
    }
  }
  if (hit < 0) return;
  const { left, right } = bounds(hit);
  const cluster = text.data.slice(offsets[hit], offsets[hit + 1]);
  let reversed = rtl.test(cluster) && !/\p{Number}/u.test(cluster);
  // Spaces and punctuation inside a bidi run follow their visual neighbours.
  if (!/[\p{Letter}\p{Number}]/u.test(cluster) && hit > 0 && hit + 2 < offsets.length) {
    reversed = bounds(hit - 1).left > left && bounds(hit + 1).left < left;
  }
  const leftHalf = screenX < (left + right) / 2;
  return leftHalf === reversed ? offsets[hit + 1] : offsets[hit];
}

// The textarea takes a UTF-16 offset. Search measured prefixes at grapheme
// boundaries so a click never splits a surrogate pair or a combining sequence.
export function textCaretAt(element: CanvasSceneTextElement, [x, y]: [number, number], group?: Element): number {
  const { lines, lineHeight, measure } = drawingTextLayout(element);
  const row = Math.max(0, Math.min(lines.length - 1, Math.floor((y - element.y) / lineHeight)));
  let start = 0;
  for (let index = 0; index < row; index++) start += lines[index].length + 1;
  const line = lines[row];
  if (!line) return start;
  const offsets = graphemeOffsets(line);
  offsets.push(line.length);
  let dx = x - element.x;
  const width = measure(line);
  if (rtl.test(line)) {
    const span = group?.querySelectorAll('tspan')[row];
    const caret = span && visualCaret(span, offsets, x);
    if (caret !== undefined) return start + caret;
    if (rtl.test(line.trimStart().charAt(0))) dx = width - dx;
  }
  if (dx <= 0) return start;
  if (dx >= width) return start + line.length;
  let left = 0;
  let right = offsets.length - 1;
  while (left < right) {
    const mid = Math.floor((left + right) / 2);
    const before = measure(line.slice(0, offsets[mid]));
    const after = measure(line.slice(0, offsets[mid + 1]));
    if (dx < (before + after) / 2) right = mid;
    else left = mid + 1;
  }
  return start + offsets[left];
}
