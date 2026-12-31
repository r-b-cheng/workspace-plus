import type { Point } from '@/features/canvas/scene-transform';
import type { CanvasArrowBinding, CanvasSceneElement } from '@/lib/types';

type Target = Extract<CanvasSceneElement, { type: 'rect' | 'ellipse' }>;

function isTarget(element: CanvasSceneElement | undefined): element is Target {
  return (element?.type === 'rect' || element?.type === 'ellipse') && element.width > 0 && element.height > 0;
}

function anchor(target: Target, binding: CanvasArrowBinding) {
  return { x: target.x + target.width * binding.x, y: target.y + target.height * binding.y };
}

export function rectangleRadius(width: number, height: number) {
  return Math.min(32, Math.min(width, height) * 0.22);
}

// In a corner the closest point is on the quarter circle, not either straight edge.
function corner(target: Target, dx: number, dy: number) {
  const { width, height } = target;
  const radius = rectangleRadius(width, height);
  const cx = dx < width / 2 ? radius : width - radius;
  const cy = dy < height / 2 ? radius : height - radius;
  if (Math.min(dx, width - dx) >= radius || Math.min(dy, height - dy) >= radius) return;
  const length = Math.hypot(dx - cx, dy - cy);
  if (!length) return;
  return { radius, length, ux: (dx - cx) / length, uy: (dy - cy) / length };
}

function onArc({ id, width, height }: Target, { ux, uy }: { ux: number; uy: number }): CanvasArrowBinding {
  const r = rectangleRadius(width, height);
  return {
    elementId: id,
    x: ((ux < 0 ? r : width - r) + r * ux) / width,
    y: ((uy < 0 ? r : height - r) + r * uy) / height,
  };
}

function adjustCorner(target: Target, binding: CanvasArrowBinding, previous?: CanvasSceneElement) {
  // Preserve the angle on resize and pull old square corners onto the new outline.
  if (previous?.type === 'rect') {
    const old = corner(previous, binding.x * previous.width, binding.y * previous.height);
    if (old && old.length >= old.radius - 1e-7) return onArc(target, old);
  }
  const arc = corner(target, binding.x * target.width, binding.y * target.height);
  return arc && arc.length > arc.radius + 1e-7 ? onArc(target, arc) : binding;
}

function rectangleAnchor(target: Target, dx: number, dy: number): CanvasArrowBinding {
  const { id, width, height } = target;
  const arc = corner(target, dx, dy);
  if (arc) return onArc(target, arc);
  // Clamp outside points to the box, and project inside points to the nearest side.
  let x = Math.max(0, Math.min(1, dx / width));
  let y = Math.max(0, Math.min(1, dy / height));
  if (x > 0 && x < 1 && y > 0 && y < 1) {
    if (Math.min(dx, width - dx) <= Math.min(dy, height - dy)) x = x < 0.5 ? 0 : 1;
    else y = y < 0.5 ? 0 : 1;
  }
  return { elementId: id, x, y };
}

function ellipseAnchor({ id, width, height }: Target, dx: number, dy: number): CanvasArrowBinding {
  const rx = width / 2;
  const ry = height / 2;
  const x = dx - rx;
  const y = dy - ry;
  // Bisect the derivative of squared distance in the pointer's quadrant.
  // Radial projection can miss the nearest edge of a very flat ellipse.
  let low = 0;
  let high = Math.PI / 2;
  for (let i = 0; i < 24; i++) {
    const angle = (low + high) / 2;
    const sin = Math.sin(angle);
    const cos = Math.cos(angle);
    const slope = (ry * ry - rx * rx) * sin * cos + rx * Math.abs(x) * sin - ry * Math.abs(y) * cos;
    if (slope < 0) low = angle;
    else high = angle;
  }
  const angle = low === 0 ? low : high;
  return {
    elementId: id,
    x: 0.5 + (x < 0 ? -0.5 : 0.5) * Math.cos(angle),
    y: 0.5 + (y < 0 ? -0.5 : 0.5) * Math.sin(angle),
  };
}

export function snapArrowPoint(
  elements: CanvasSceneElement[],
  pointer: Point,
  zoom: number,
  lockedCoordinate?: 'x' | 'y',
) {
  let best: Point & { binding?: CanvasArrowBinding } = pointer;
  let radius = 12 / zoom;
  for (const target of elements) {
    if (!isTarget(target)) continue;
    const dx = pointer.x - target.x;
    const dy = pointer.y - target.y;
    if (dx < -radius || dy < -radius || dx > target.width + radius || dy > target.height + radius) continue;
    const binding = target.type === 'rect' ? rectangleAnchor(target, dx, dy) : ellipseAnchor(target, dx, dy);
    const point = anchor(target, binding);
    if (lockedCoordinate && Math.abs(point[lockedCoordinate] - pointer[lockedCoordinate]) > 1e-8) continue;
    const distance = Math.hypot(pointer.x - point.x, pointer.y - point.y);
    if (distance <= radius) {
      radius = distance;
      best = { ...point, binding };
    }
  }
  return best;
}

// Resolve after the entire batch so an arrow may precede its target. When the
// target disappears, retain the last absolute endpoint as a free point.
export function resolveArrowBindings(
  elements: CanvasSceneElement[],
  existingIndex?: Map<string, CanvasSceneElement>,
  resized?: Map<string, CanvasSceneElement>,
): CanvasSceneElement[] {
  if (!elements.some((element) => element.type === 'arrow' && (element.startBinding || element.endBinding))) {
    return elements;
  }
  const byId = existingIndex ?? new Map(elements.map((element) => [element.id, element]));
  return elements.map((element) => {
    if (element.type !== 'arrow' || (!element.startBinding && !element.endBinding)) return element;
    const arrow = { ...element };
    for (const key of ['startBinding', 'endBinding'] as const) {
      let binding = arrow[key];
      if (!binding) continue;
      const target = byId.get(binding.elementId);
      if (target?.type === 'rect' && isTarget(target)) {
        binding = adjustCorner(target, binding, resized?.get(target.id));
        arrow[key] = binding;
      }
      const point = isTarget(target) ? anchor(target, binding) : null;
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        delete arrow[key];
      } else if (key === 'startBinding') {
        arrow.x1 = point.x;
        arrow.y1 = point.y;
      } else {
        arrow.x2 = point.x;
        arrow.y2 = point.y;
      }
    }
    return arrow;
  });
}
