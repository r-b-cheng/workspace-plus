import type { CanvasSceneElement } from '@/lib/types';

export type Anchor = { elementId: string; x: number; y: number };
export type Drawing = CanvasSceneElement & {
  fontFamily?: 'sans' | 'serif' | 'mono';
  startBinding?: Anchor;
  endBinding?: Anchor;
};
export type Point = [number, number];

export const MAX_FILE_BYTES = 12 * 1024 * 1024;

export function checkSize(elementCount: number, pointCount = 0, textLength = 0) {
  if (elementCount > 10000) throw new Error('单次最多支持 10,000 个元素。');
  if (pointCount > 200000) throw new Error('单次最多支持 200,000 个路径点。');
  if (textLength > 200000) throw new Error('单次最多支持 200,000 个文字字符。');
}

export function coordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e7;
}

export function isPoint(value: unknown): value is Point {
  return Array.isArray(value) && value.length === 2 && coordinate(value[0]) && coordinate(value[1]);
}

export function validSize(value: unknown): value is number {
  return coordinate(value) && value > 0 && value <= 1024;
}

// SVG paint also accepts external url(...) references. Only exchange literal colors.
export function literalColor(value: unknown): value is string {
  return typeof value === 'string' && /^(?:transparent|#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8}))$/i.test(value);
}

export class Issues {
  private counts = new Map<string, number>();

  add(message: string, count = 1) {
    if (count) this.counts.set(message, (this.counts.get(message) ?? 0) + count);
  }

  list() {
    return Array.from(this.counts, ([message, count]) => `${message}（${count}）`);
  }
}
