import { renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { useWorkspaceViewport } from '@/features/canvas/workspace-viewport';

afterEach(() => localStorage.clear());

it('切换任务或退出时保留最后一次缩放、平移，两个任务独立恢复', () => {
  const view = { x: -421.25, y: 35.75, zoom: 1.75 };
  const a = renderHook(() => useWorkspaceViewport('a'));
  a.result.current.onViewportChange({ ...view, x: 15 });
  a.result.current.onViewportChange(view);
  a.unmount();
  const b = renderHook(() => useWorkspaceViewport('b'));
  expect(b.result.current.defaultViewport).toEqual({ x: 0, y: 0, zoom: 1 });
  b.result.current.onViewportChange({ ...view, zoom: 0.5 });
  window.dispatchEvent(new Event('pagehide'));
  expect(renderHook(() => useWorkspaceViewport('a')).result.current.defaultViewport).toEqual(view);
  expect(renderHook(() => useWorkspaceViewport('b')).result.current.defaultViewport.zoom).toBe(0.5);
});

it('损坏的视角回退到原点并忽略无效移动', () => {
  for (const stored of ['invalid', '{"x":1,"y":2,"zoom":0}', '{"x":1e999,"y":2,"zoom":1}']) {
    localStorage.setItem('workspace-plus:viewport:a', stored);
    const panel = renderHook(() => useWorkspaceViewport('a'));
    expect(panel.result.current.defaultViewport).toEqual({ x: 0, y: 0, zoom: 1 });
    panel.result.current.onViewportChange({ x: 2, y: 1, zoom: 1 });
    panel.result.current.onViewportChange({ x: NaN, y: 1, zoom: 1 });
    panel.result.current.onMoveEnd();
    expect(JSON.parse(localStorage.getItem('workspace-plus:viewport:a')!).x).toBe(2);
    panel.unmount();
  }
});
