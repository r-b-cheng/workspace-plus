import type { CanvasFontFamily, CanvasSceneElement } from '@/lib/types';

export type DrawingStyle = {
  color?: string;
  strokeWidth?: number;
  fill?: string | null;
  fontFamily?: CanvasFontFamily;
  fontSize?: number;
};

const STYLE_KEY = 'workspace-plus.drawing-style.v2';

// Only explicit choices become defaults. In particular a new pen stroke stays
// blue until the user picks a color, regardless of which shape was selected.
export function readDrawingStyle(): DrawingStyle {
  const style: DrawingStyle = {};
  try {
    const saved = JSON.parse(localStorage.getItem(STYLE_KEY) ?? '{}');
    const hex = /^#[0-9a-f]{6}$/i;
    if (typeof saved.color === 'string' && hex.test(saved.color)) style.color = saved.color;
    if (saved.fill === null || (typeof saved.fill === 'string' && hex.test(saved.fill))) style.fill = saved.fill;
    if (Number.isFinite(saved.strokeWidth) && saved.strokeWidth > 0) style.strokeWidth = saved.strokeWidth;
    if (Number.isFinite(saved.fontSize) && saved.fontSize > 0) style.fontSize = saved.fontSize;
    if (['sans', 'serif', 'mono'].includes(saved.fontFamily)) style.fontFamily = saved.fontFamily;
  } catch {
    // Local preferences may be missing or unavailable in the webview.
  }
  return style;
}

export function saveDrawingStyle(style: DrawingStyle) {
  try {
    localStorage.setItem(STYLE_KEY, JSON.stringify(style));
  } catch {
    // The active canvas still keeps the choices in memory.
  }
}

export function applyDrawingStyle(element: CanvasSceneElement, style: DrawingStyle): CanvasSceneElement {
  const next = { ...element };
  if (style.color) next.color = style.color;
  if (next.type === 'text') {
    if (style.fontFamily) next.fontFamily = style.fontFamily;
    if (style.fontSize) next.fontSize = style.fontSize;
  } else {
    if (style.strokeWidth) next.strokeWidth = style.strokeWidth;
    if ((next.type === 'rect' || next.type === 'ellipse') && style.fill !== undefined) {
      next.fill = style.fill;
    }
  }
  return next;
}
