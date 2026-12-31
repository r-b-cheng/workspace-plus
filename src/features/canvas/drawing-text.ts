import { findClusterBreak } from '@codemirror/state';

import type { CanvasFontFamily, CanvasSceneTextElement } from '@/lib/types';
import { DEFAULT_SCENE_FONT_SIZE } from './scene';

const FONT_STACKS: Record<CanvasFontFamily, string> = {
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

// The textarea takes a UTF-16 offset. Search measured prefixes at grapheme
// boundaries so a click never splits a surrogate pair or a combining sequence.
export function textCaretAt(element: CanvasSceneTextElement, [x, y]: [number, number]): number {
  const { lines, lineHeight, measure } = drawingTextLayout(element);
  const row = Math.max(0, Math.min(lines.length - 1, Math.floor((y - element.y) / lineHeight)));
  let start = 0;
  for (let index = 0; index < row; index++) start += lines[index].length + 1;
  const line = lines[row];
  const dx = x - element.x;
  if (dx <= 0 || !line) return start;
  if (dx >= measure(line)) return start + line.length;
  const offsets = graphemeOffsets(line);
  offsets.push(line.length);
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
