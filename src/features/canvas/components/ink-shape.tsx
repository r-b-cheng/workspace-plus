import { getStroke } from 'perfect-freehand';
import { memo, useId } from 'react';

import type { CanvasSceneElement, CanvasScenePathElement, CanvasSceneTextElement } from '@/lib/types';
import { rectangleRadius } from '../arrow-bindings';
import { DEFAULT_SCENE_STROKE_WIDTH } from '../scene';
import { penCoordinate } from '../scene-transform';

type Shape = Exclude<CanvasSceneElement, CanvasSceneTextElement>;

// Two passes share endpoints. Only the control points drift, in local units,
// so a drag, preview, paste or zoom cannot reroll the stroke.
function rectangle(w: number, h: number, drift: number) {
  const r = rectangleRadius(w, h);
  const k = r * 0.45;
  return `M ${r} 0
    C ${w * 0.37} ${-drift} ${w * 0.8} ${drift * 0.4} ${w - r} 0
    C ${w - k + drift} 0 ${w + drift} ${k - drift} ${w} ${r}
    C ${w - drift} ${h * 0.4} ${w + drift} ${h * 0.7} ${w} ${h - r}
    C ${w} ${h - k} ${w - k} ${h + drift} ${w - r} ${h}
    C ${w * 0.62} ${h + drift} ${w * 0.38} ${h} ${r} ${h}
    C ${k} ${h} 0 ${h - k} 0 ${h - r}
    C ${drift} ${h * 0.63} 0 ${h * 0.38} 0 ${r}
    C 0 ${k} ${k} ${drift} ${r} 0 Z`;
}

function ellipse(w: number, h: number, drift: number) {
  const x = w / 2;
  const y = h / 2;
  const dx = x * 0.5523;
  const dy = y * 0.5523;
  return `M ${x} 0
    C ${x + dx + drift} 0 ${w - drift} ${y - dy} ${w} ${y}
    C ${w + drift} ${y + dy} ${x + dx} ${h - drift} ${x} ${h}
    C ${x - dx} ${h + drift} ${-drift} ${y + dy} 0 ${y}
    C ${drift} ${y - dy} ${x - dx - drift} ${drift} ${x} 0 Z`;
}

function segment(length: number, head: number, drift: number) {
  const shaft = `M 0 0 C ${length * 0.28} ${-drift} ${length * 0.8} ${drift * 1.4} ${length} 0`;
  if (!head) return shaft;
  const wing = head * 0.35;
  return `${shaft} M ${length - head} ${-wing}
    Q ${length - head / 2} ${-wing * 0.62 + drift / 3} ${length} 0
    Q ${length - head / 2} ${wing * 0.45 - drift / 3} ${length - head} ${wing}`;
}

const SCENE_OUTLINE_POINTS = 32768;
const penLimits = new WeakMap<CanvasScenePathElement, number>();

function outlinePointLimit(samples: number) {
  return 44 + 4 * samples;
}

function estimatePenLimit({ points }: CanvasScenePathElement) {
  if (points.length > 2048) return 0;
  // Usually two outline points per sample plus the cap. Each sharp turn
  // adds two 14-point fans. Allow one even on a short, ordinary stroke.
  const limit = outlinePointLimit(points.length);
  let estimate = 16 + 2 * points.length;
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i];
    if (x !== penCoordinate(x) || y !== penCoordinate(y)) return 0;
    if (i < 2) continue;
    const [bx, by] = points[i - 1];
    const [ax, ay] = points[i - 2];
    if ((x - bx) * (bx - ax) + (y - by) * (by - ay) <= 0) estimate += 28;
    if (estimate > limit) return 0;
  }
  return limit;
}

// Scene edits replace path objects. Reuse estimates for untouched paths,
// including rejected ones, when a different element moves or changes.
function penLimit(element: CanvasScenePathElement) {
  const cached = penLimits.get(element);
  if (cached !== undefined) return cached;
  const limit = estimatePenLimit(element);
  penLimits.set(element, limit);
  return limit;
}

export function planPenOutlines(elements: CanvasSceneElement[]) {
  const limits = new Map<CanvasSceneElement, number>();
  let remaining = SCENE_OUTLINE_POINTS;
  // A new stroke is appended to the scene, so its preview has exactly
  // the same space available as it will have after pointer-up.
  function previewLimit(element: CanvasSceneElement) {
    if (element.type !== 'path') return 0;
    const limit = penLimit(element);
    return limit <= remaining ? limit : 0;
  }
  for (const element of elements) {
    if (remaining < outlinePointLimit(2)) break;
    const limit = previewLimit(element);
    if (!limit) continue;
    limits.set(element, limit);
    remaining -= limit;
  }
  return { limits, previewLimit };
}

function SimplePen({ points, width, color }: { points: [number, number][]; width: number; color: string }) {
  const id = useId();
  let path = '';
  for (const [x, y] of points) {
    path += `${path ? 'L' : 'M'}${penCoordinate(x)} ${penCoordinate(y)}`;
  }
  return (
    <g fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round">
      <path id={id} d={path} />
      <use href={`#${id}`} stroke="transparent" strokeWidth={Math.max(12, width + 8)} />
    </g>
  );
}

function penOutline(points: [number, number][], width: number, limit: number) {
  if (!limit) return null;
  const outline = getStroke(points, {
    size: width * 1.6,
    thinning: 0.24,
    smoothing: 0.5,
    streamline: 0.12,
    end: { taper: width * 2.5 },
    last: true,
  });
  // Keep the input samples intact for edits and exchange. Limit precision
  // only on the much denser display outline of a long pen stroke.
  if (!outline.length || outline.length > limit) return null;
  if (outline.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) return null;
  let [px, py] = outline[outline.length - 1];
  let path = `M${px} ${py} Q`;
  for (const [x, y] of outline) {
    path += `${px.toFixed(2)} ${py.toFixed(2)} ${((x + px) / 2).toFixed(2)} ${((y + py) / 2).toFixed(2)} `;
    px = x;
    py = y;
  }
  return path + 'Z';
}

export const InkShape = memo(function InkShape({ element, color, outlineLimit }: {
  element: Shape;
  color: string;
  outlineLimit?: number;
}) {
  const width = element.strokeWidth ?? DEFAULT_SCENE_STROKE_WIDTH;
  const hitWidth = Math.max(12, width + 8);
  if (element.type === 'path') {
    const path = penOutline(element.points, penCoordinate(width), outlineLimit ?? penLimit(element));
    if (!path) return <SimplePen points={element.points} width={penCoordinate(width)} color={color} />;
    return (
      <path
        d={path}
        fill={color}
        stroke="transparent"
        strokeWidth={hitWidth}
        strokeLinejoin="round"
      />
    );
  }

  let transform: string;
  let fill = 'none';
  let primary: string;
  let second: string;
  if (element.type === 'rect' || element.type === 'ellipse') {
    const { x, y, width: w, height: h } = element;
    const draw = element.type === 'rect' ? rectangle : ellipse;
    const drift = Math.min(2.25, w / 40, h / 40, width * 1.2);
    transform = `translate(${x} ${y})`;
    fill = element.fill ?? 'transparent';
    primary = draw(w, h, drift);
    second = draw(w, h, -drift * 0.85);
  } else {
    const { x1, x2, y1, y2 } = element;
    const length = Math.hypot(x2 - x1, y2 - y1);
    const head = element.type === 'arrow' ? Math.min(length * 0.45, 16 + width * 4, 40) : 0;
    const drift = Math.min(length / 90, width, 1.75);
    transform = `translate(${x1} ${y1}) rotate(${Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI})`;
    primary = segment(length, head, drift);
    second = segment(length, head, -drift * 0.7);
  }
  return (
    <g transform={transform} stroke={color} strokeLinecap="round" strokeLinejoin="round" fill="none">
      {fill === 'none' && <path d={primary} stroke="transparent" strokeWidth={hitWidth} />}
      <path d={primary} fill={fill} strokeWidth={width} />
      <path d={second} strokeWidth={width * 0.72} />
    </g>
  );
});
