import type { Viewport } from '@xyflow/react';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

export const MIN_ZOOM = 0.35;
export const MAX_ZOOM = 2;

function validViewport(value: Viewport | null): value is Viewport {
  return !!value && Number.isFinite(value.x) && Number.isFinite(value.y) &&
    Number.isFinite(value.zoom) && value.zoom >= MIN_ZOOM && value.zoom <= MAX_ZOOM &&
    Number.isSafeInteger(Math.trunc(value.x)) && Number.isSafeInteger(Math.trunc(value.y));
}

function readViewport(key: string): Viewport {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (validViewport(saved)) return { x: saved.x, y: saved.y, zoom: saved.zoom };
  } catch {
    // A corrupt preference or disabled storage must not block the canvas.
  }
  return { x: 0, y: 0, zoom: 1 };
}

// WorkspaceCanvas remounts on task switches. Keep view navigation independent
// of content saves so panning never rewrites a potentially large drawing.
export function useWorkspaceViewport(workspaceId: string) {
  const key = `workspace-plus:viewport:${workspaceId}`;
  const [defaultViewport] = useState(() => readViewport(key));
  const pending = useRef<Viewport | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    if (!pending.current) return;
    try {
      localStorage.setItem(key, JSON.stringify(pending.current));
      pending.current = null;
    } catch {
      // Keep navigation usable even when local preferences are unavailable.
    }
  }, [key]);
  useLayoutEffect(() => {
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [flush]);
  const onViewportChange = useCallback((viewport: Viewport) => {
    if (!validViewport(viewport)) return;
    pending.current = viewport;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 150);
  }, [flush]);
  return { defaultViewport, onViewportChange, onMoveEnd: flush };
}
