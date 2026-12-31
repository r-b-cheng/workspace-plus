import { useReactFlow, useViewport } from '@xyflow/react';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';

import { snapArrowPoint } from '@/features/canvas/arrow-bindings';
import { isTypingTarget } from '@/features/canvas/clipboard-images';
import { hasDrawingFocus } from '@/features/canvas/drawing-clipboard';
import { cryptoRandomId } from '@/features/canvas/persist';
import {
  DEFAULT_SCENE_COLOR,
  DEFAULT_SCENE_FONT_SIZE,
  DEFAULT_SCENE_INK_COLOR,
  DEFAULT_SCENE_STROKE_WIDTH,
  defaultElementColor,
  inkColor,
} from '@/features/canvas/scene';
import {
  arrowNudge,
  boundingBox,
  cursorForHandle,
  handlePosition,
  handleWorldSize,
  handlesFor,
  lockAxis,
  MIN_SHAPE_SIZE,
  moveSelection,
  moveLineEndpoint,
  MOVE_DRAG_THRESHOLD_PX,
  NUDGE_STEP,
  NUDGE_STEP_SHIFT,
  resizeElement,
  type TransformHandle,
} from '@/features/canvas/scene-transform';
import { useCanvasStore } from '@/features/canvas/store/canvas-store';
import type { CanvasArrowBinding, CanvasSceneElement, CanvasSceneTextElement } from '@/lib/types';
import { applyDrawingStyle, readDrawingStyle, saveDrawingStyle, type DrawingStyle } from '../drawing-style';
import { drawingTextLayout, textCaretAt } from '../drawing-text';
import { DrawingStyleBar } from './drawing-style-bar';
import { DrawingTextEditor, type TextDraft } from './drawing-text-editor';

const PATH_POINT_GAP = 2;
const CANVAS_MIN_ZOOM = 0.35;
const CANVAS_MAX_ZOOM = 2;

function canvasInk(element: { type: string; color?: string }): string {
  const color = inkColor(element);
  return color.toLowerCase() === DEFAULT_SCENE_INK_COLOR ? 'var(--studio-ink)' : color;
}


function clampCanvasZoom(zoom: number): number {
  return Math.min(CANVAS_MAX_ZOOM, Math.max(CANVAS_MIN_ZOOM, zoom));
}

type PathDraft = { type: 'path'; points: [number, number][] };
type SegmentDraft = {
  type: 'arrow' | 'line';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  startBinding?: CanvasArrowBinding;
  endBinding?: CanvasArrowBinding;
};
type BoxDraft = { type: 'rect' | 'ellipse'; x1: number; y1: number; x2: number; y2: number };
type Draft = PathDraft | SegmentDraft | BoxDraft;

type TransformSession = {
  pointerId: number;
  elementId: string;
  kind: 'move' | 'resize' | 'endpoint';
  handle?: TransformHandle;
  originFlow: [number, number];
  originClient: [number, number];
  snapshot: CanvasSceneElement;
  group?: CanvasSceneElement[];
  moved: boolean;
};

type DrawingLayerProps = {
  onSelectElements: (ids: string[], focusCanvas?: boolean) => void;
};

export type DrawingLayerHandle = {
  openTextDraft: (x: number, y: number, existing?: CanvasSceneTextElement) => void;
};

function distance(a: [number, number], b: [number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function boxFromCorners(x1: number, y1: number, x2: number, y2: number) {
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}

function pathD(points: [number, number][]): string {
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point[0]} ${point[1]}`).join(' ');
}

export const DrawingLayer = forwardRef<DrawingLayerHandle, DrawingLayerProps>(function DrawingLayer(
  { onSelectElements },
  ref,
) {
  const scene = useCanvasStore((state) => state.scene);
  const drawingTool = useCanvasStore((state) => state.drawingTool);
  const selectedElementIds = useCanvasStore((state) => state.selectedElementIds);
  const setDrawingTool = useCanvasStore((state) => state.setDrawingTool);
  const upsertSceneElements = useCanvasStore((state) => state.upsertSceneElements);
  const removeSceneElements = useCanvasStore((state) => state.removeSceneElements);
  const { screenToFlowPosition, getViewport, setViewport } = useReactFlow();
  const viewport = useViewport();
  const svgRef = useRef<SVGSVGElement>(null);
  const panRef = useRef<{ lastX: number; lastY: number } | null>(null);
  const transformRef = useRef<TransformSession | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [style, setStyle] = useState(readDrawingStyle);
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null);
  const [transformKind, setTransformKind] = useState<'move' | 'resize' | null>(null);
  const [transformActive, setTransformActive] = useState(false);
  const textHit = useRef<{ id: string; caret: number } | null>(null);
  const drawing = drawingTool !== 'select';

  const flowPoint = useCallback(
    (event: { clientX: number; clientY: number }): [number, number] => {
      const point = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      return [point.x, point.y];
    },
    [screenToFlowPosition],
  );

  const openTextDraft = useCallback((x: number, y: number, existing?: CanvasSceneTextElement, caret?: number) => {
    const element: CanvasSceneTextElement = existing ?? {
      id: cryptoRandomId(), type: 'text', x, y, text: '',
      color: style.color ?? DEFAULT_SCENE_INK_COLOR,
      fontFamily: style.fontFamily ?? 'sans',
      fontSize: style.fontSize ?? DEFAULT_SCENE_FONT_SIZE,
    };
    textHit.current = null;
    setDrawingTool('select');
    setTextDraft({ element, caret: caret ?? element.text.length });
  }, [setDrawingTool, style]);

  useImperativeHandle(ref, () => ({ openTextDraft }), [openTextDraft]);

  const cancelDraft = useCallback(() => {
    setDraft(null);
    setTextDraft(null);
  }, []);

  const rememberStyle = useCallback((patch: DrawingStyle) => {
    const next = { ...style, ...patch };
    setStyle(next);
    saveDrawingStyle(next);
  }, [style]);

  const clearTransform = useCallback(() => {
    const session = transformRef.current;
    if (session?.kind === 'resize' && session.snapshot.type === 'text') {
      const current = useCanvasStore.getState().scene.elements.find((item) => item.id === session.elementId);
      if (current?.type === 'text' && current.fontSize && current.fontSize !== session.snapshot.fontSize) {
        rememberStyle({ fontSize: current.fontSize });
      }
    }
    transformRef.current = null;
    setTransformKind(null);
    setTransformActive(false);
  }, [rememberStyle]);

  useEffect(() => {
    if (drawingTool !== 'text' && drawingTool !== 'select') {
      setTextDraft(null);
    }
    if (drawingTool === 'select') {
      setDraft(null);
    }
  }, [drawingTool]);

  useEffect(() => {
    if (selectedElementIds.length !== 1 || selectedElementIds[0] !== textHit.current?.id) {
      textHit.current = null;
    }
  }, [selectedElementIds]);

  function finishText(text: string, returnFocus: boolean) {
    if (!textDraft) return;
    const { element } = textDraft;
    if (!text) removeSceneElements([element.id]);
    onSelectElements(text ? [element.id] : [], returnFocus);
    setTextDraft(null);
  }

  useEffect(() => {
    function editSelectedText(event: KeyboardEvent) {
      if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing || event.repeat ||
          event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || drawing || textDraft) return;
      if (event.target instanceof Element && event.target !== document.body &&
          !svgRef.current?.contains(event.target) && event.target !== svgRef.current?.closest('.workspace-canvas')) return;
      const { scene, selectedElementIds } = useCanvasStore.getState();
      if (selectedElementIds.length !== 1) return;
      const element = scene.elements.find((item) => item.id === selectedElementIds[0]);
      if (element?.type !== 'text') return;
      event.preventDefault();
      const hit = textHit.current;
      openTextDraft(element.x, element.y, element, hit?.id === element.id ? hit.caret : undefined);
    }
    window.addEventListener('keydown', editSelectedText);
    return () => window.removeEventListener('keydown', editSelectedText);
  }, [drawing, openTextDraft, textDraft]);

  const applyTransform = useCallback(
    (event: PointerEvent) => {
      const session = transformRef.current;
      if (!session || session.pointerId !== event.pointerId) {
        return;
      }
      const [x, y] = flowPoint(event);
      if (session.kind === 'move') {
        if (!session.moved) {
          const screenDist = Math.hypot(event.clientX - session.originClient[0], event.clientY - session.originClient[1]);
          if (screenDist < MOVE_DRAG_THRESHOLD_PX) {
            return;
          }
          session.moved = true;
          setTransformKind('move');
        }
        const [originX, originY] = session.originFlow;
        upsertSceneElements(moveSelection(session.group ?? [session.snapshot], x - originX, y - originY));
        return;
      }
      if (session.kind === 'endpoint' && (session.handle === 'start' || session.handle === 'end')) {
        const moved = moveLineEndpoint(session.snapshot, session.handle, { x, y }, { lockAxis: event.shiftKey });
        if (moved.type === 'arrow') {
          const point = handlePosition(moved, session.handle);
          const lockedCoordinate = event.shiftKey ? (moved.y1 === moved.y2 ? 'y' : 'x') : undefined;
          const snap = snapArrowPoint(useCanvasStore.getState().scene.elements, point, viewport.zoom, lockedCoordinate);
          moved[session.handle === 'start' ? 'startBinding' : 'endBinding'] = snap.binding;
        }
        upsertSceneElements([moved]);
        return;
      }
      if (session.kind === 'resize' && session.handle && session.handle !== 'start' && session.handle !== 'end') {
        const pointer = { x, y };
        if (session.snapshot.type === 'text') {
          const corner = handlePosition(session.snapshot, session.handle);
          pointer.x += corner.x - session.originFlow[0];
          pointer.y += corner.y - session.originFlow[1];
        }
        upsertSceneElements([
          resizeElement(session.snapshot, session.handle, pointer, { keepAspect: event.shiftKey, zoom: viewport.zoom }),
        ]);
      }
    },
    [flowPoint, upsertSceneElements, viewport.zoom],
  );

  useEffect(() => {
    if (!transformActive) {
      return;
    }
    const onMove = (event: PointerEvent) => {
      applyTransform(event);
    };
    const onUp = (event: PointerEvent) => {
      const session = transformRef.current;
      if (!session || session.pointerId !== event.pointerId) {
        return;
      }
      const svg = svgRef.current;
      if (svg?.hasPointerCapture(event.pointerId)) {
        svg.releasePointerCapture(event.pointerId);
      }
      if (event.type === 'pointerup' && session.group && !session.moved) {
        onSelectElements([session.elementId]);
      }
      clearTransform();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [applyTransform, clearTransform, onSelectElements, transformActive]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !drawing) {
      return;
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const current = getViewport();
      const rect = svg.getBoundingClientRect();
      const pointerX = event.clientX - rect.left;
      const pointerY = event.clientY - rect.top;
      const factor = event.deltaMode === 1 ? 0.05 : 0.002;
      const nextZoom = clampCanvasZoom(current.zoom * Math.exp(-event.deltaY * factor));
      if (nextZoom === current.zoom) {
        return;
      }
      const ratio = nextZoom / current.zoom;
      setViewport({
        x: pointerX - (pointerX - current.x) * ratio,
        y: pointerY - (pointerY - current.y) * ratio,
        zoom: nextZoom,
      });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [drawing, getViewport, setViewport]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof Element && event.target.closest('[role="dialog"]')) {
        return;
      }
      if (event.key === 'Escape') {
        clearTransform();
        cancelDraft();
        setDrawingTool('select');
        return;
      }
      if (event.defaultPrevented || event.isComposing || isTypingTarget(event.target) ||
          !hasDrawingFocus(svgRef.current?.closest('.workspace-canvas') ?? null)) return;
      const nudge = arrowNudge(event.key);
      if (nudge) {
        const state = useCanvasStore.getState();
        if (state.drawingTool !== 'select' || state.selectedElementIds.length === 0) {
          return;
        }
        event.preventDefault();
        const step = event.shiftKey ? NUDGE_STEP_SHIFT : NUDGE_STEP;
        const selected = new Set(state.selectedElementIds);
        const group = state.scene.elements.filter((element) => selected.has(element.id));
        upsertSceneElements(moveSelection(group, nudge.x * step, nudge.y * step));
        return;
      }
      if (event.key !== 'Delete' && event.key !== 'Backspace') {
        return;
      }
      const ids = useCanvasStore.getState().selectedElementIds;
      if (ids.length === 0) {
        return;
      }
      event.preventDefault();
      removeSceneElements(ids);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cancelDraft, clearTransform, removeSceneElements, setDrawingTool, upsertSceneElements]);

  const beginTransform = useCallback(
    (event: ReactPointerEvent, session: Omit<TransformSession, 'pointerId' | 'originFlow' | 'originClient'>) => {
      event.stopPropagation();
      event.preventDefault();
      const [x, y] = flowPoint(event);
      transformRef.current = {
        ...session,
        pointerId: event.pointerId,
        originFlow: [x, y],
        originClient: [event.clientX, event.clientY],
      };
      // Capture on the text itself so click/dblclick keep their original target.
      if (session.snapshot.type === 'text' && session.kind === 'move') {
        event.currentTarget.setPointerCapture(event.pointerId);
      } else {
        svgRef.current?.setPointerCapture(event.pointerId);
      }
      setTransformActive(true);
      if (session.kind !== 'move') {
        setTransformKind('resize');
      }
    },
    [flowPoint],
  );

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!drawing) {
      return;
    }
    if (event.button === 1 || event.button === 2) {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      panRef.current = { lastX: event.clientX, lastY: event.clientY };
      return;
    }
    if (event.button !== 0) {
      return;
    }
    if (drawingTool === 'text') {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    const [x, y] = flowPoint(event);
    if (drawingTool === 'pen') {
      setDraft({ type: 'path', points: [[x, y]] });
      return;
    }
    if (drawingTool === 'arrow') {
      const start = snapArrowPoint(scene.elements, { x, y }, viewport.zoom);
      setDraft({ type: 'arrow', x1: start.x, y1: start.y, x2: start.x, y2: start.y, startBinding: start.binding });
      return;
    }
    if (drawingTool === 'line') {
      setDraft({ type: drawingTool, x1: x, y1: y, x2: x, y2: y });
      return;
    }
    if (drawingTool === 'rect' || drawingTool === 'ellipse') {
      setDraft({ type: drawingTool, x1: x, y1: y, x2: x, y2: y });
    }
  };

  function extendArrow(arrow: SegmentDraft, [x, y]: [number, number]): SegmentDraft {
    const end = snapArrowPoint(scene.elements, { x, y }, viewport.zoom);
    return { ...arrow, x2: end.x, y2: end.y, endBinding: end.binding };
  }

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    // The window listener also handles moves outside the SVG.
    if (transformRef.current) return;
    if (panRef.current) {
      const current = getViewport();
      const dx = event.clientX - panRef.current.lastX;
      const dy = event.clientY - panRef.current.lastY;
      panRef.current = { lastX: event.clientX, lastY: event.clientY };
      setViewport({ x: current.x + dx, y: current.y + dy, zoom: current.zoom });
      return;
    }
    if (!draft) {
      return;
    }
    const [x, y] = flowPoint(event);
    if (draft.type === 'path') {
      const last = draft.points[draft.points.length - 1];
      if (!last || distance(last, [x, y]) < PATH_POINT_GAP) {
        return;
      }
      setDraft({ type: 'path', points: [...draft.points, [x, y]] });
      return;
    }
    if (draft.type === 'arrow') {
      setDraft(extendArrow(draft, [x, y]));
      return;
    }
    if (draft.type === 'line' && event.shiftKey) {
      const locked = lockAxis(draft.x1, draft.y1, x, y);
      setDraft({ ...draft, ...locked });
      return;
    }
    setDraft({ ...draft, x2: x, y2: y });
  };

  const onPointerUp = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (transformRef.current) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (panRef.current) {
      panRef.current = null;
      return;
    }
    if (event.type === 'pointercancel') {
      setDraft(null);
      return;
    }
    if (drawingTool === 'text' && event.button === 0) {
      event.preventDefault();
      event.stopPropagation();
      const [x, y] = flowPoint(event);
      openTextDraft(x, y);
      return;
    }
    if (!draft) {
      return;
    }
    let nextDraft = draft;
    if (draft.type === 'arrow') {
      nextDraft = extendArrow(draft, flowPoint(event));
    } else if (draft.type === 'line' && event.shiftKey) {
      nextDraft = { ...draft, ...lockAxis(draft.x1, draft.y1, draft.x2, draft.y2) };
    }
    const created = elementFromDraft(nextDraft);
    setDraft(null);
    if (created) {
      upsertSceneElements([applyDrawingStyle(created, style)]);
    }
  };

  const onElementPointerDown = (event: ReactPointerEvent, id: string) => {
    if (drawing) {
      return;
    }
    if (event.button !== 0) {
      return;
    }
    const element = useCanvasStore.getState().scene.elements.find((item) => item.id === id);
    if (!element) {
      return;
    }
    if (element.type === 'text') {
      svgRef.current?.focus({ preventScroll: true });
      textHit.current = { id, caret: textCaretAt(element, flowPoint(event), event.currentTarget) };
    }
    if (event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      onSelectElements(selectedElementIds.includes(id)
        ? selectedElementIds.filter((selected) => selected !== id)
        : [...selectedElementIds, id]);
      return;
    }
    const group = selected.size > 1 && selected.has(id)
      ? scene.elements.filter((item) => selected.has(item.id))
      : undefined;
    onSelectElements(group ? selectedElementIds : [id]);
    beginTransform(event, {
      elementId: id,
      kind: 'move',
      snapshot: element,
      group,
      moved: false,
    });
  };

  const onHandlePointerDown = (event: ReactPointerEvent, element: CanvasSceneElement, handle: TransformHandle) => {
    if (drawing) {
      return;
    }
    if (event.button !== 0) {
      return;
    }
    onSelectElements([element.id]);
    if (handle === 'start' || handle === 'end') {
      beginTransform(event, {
        elementId: element.id,
        kind: 'endpoint',
        handle,
        snapshot: element,
        moved: true,
      });
      return;
    }
    beginTransform(event, {
      elementId: element.id,
      kind: 'resize',
      handle,
      snapshot: element,
      moved: true,
    });
  };

  const onElementDoubleClick = (event: ReactMouseEvent, element: CanvasSceneElement) => {
    if (element.type !== 'text') {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    openTextDraft(element.x, element.y, element, textCaretAt(element, flowPoint(event), event.currentTarget));
  };

  const previewShape = draft ? elementFromDraft(draft, 'draft-preview') : null;
  const preview = previewShape ? applyDrawingStyle(previewShape, style) : null;
  const canvasHost = svgRef.current?.closest('[data-testid="workspace-canvas"]');
  const selected = new Set(selectedElementIds);
  const selection = scene.elements.filter((element) => selected.has(element.id));
  const activeArrow = draft?.type === 'arrow' ? draft : transformKind === 'resize' ? selection[0] : null;
  const selectedElement = selection[0];

  function changeStyle(patch: DrawingStyle) {
    upsertSceneElements(selection.map((element) => applyDrawingStyle(element, patch)));
    rememberStyle(patch);
  }

  return (
    <>
      <svg
        ref={svgRef}
        tabIndex={-1}
        className="canvas-drawing-layer"
        data-testid="canvas-drawing-layer"
        data-drawing={drawing ? 'true' : 'false'}
        data-transform={transformKind ?? undefined}
        pointerEvents={drawing ? 'auto' : 'none'}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClick={(event) => {
          if (drawingTool === 'text' || textDraft) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onContextMenu={drawing ? (event) => event.preventDefault() : undefined}
      >
        <defs>
          {scene.elements.map((element) =>
            element.type === 'arrow' ? <ArrowMarker key={element.id} id={element.id} color={canvasInk(element)} /> : null,
          )}
          {preview?.type === 'arrow' ? <ArrowMarker id={preview.id} color={canvasInk(preview)} /> : null}
        </defs>
        <g transform={`translate(${viewport.x},${viewport.y}) scale(${viewport.zoom})`}>
          {scene.elements.map((element) => element.id === textDraft?.element.id ? null : (
            <SceneElementShape
              key={element.id}
              element={element}
              selected={selected.has(element.id)}
              drawing={drawing}
              grabbing={transformKind === 'move' && transformRef.current?.elementId === element.id}
              onSelectElements={onSelectElements}
              onPointerDown={onElementPointerDown}
              onDoubleClick={onElementDoubleClick}
            />
          ))}
          {preview ? (
            <SceneElementShape
              element={preview}
              selected={false}
              drawing
              grabbing={false}
              onPointerDown={() => undefined}
              onDoubleClick={() => undefined}
            />
          ) : draft?.type === 'path' && draft.points[0] ? (
            <circle
              cx={draft.points[0][0]} cy={draft.points[0][1]}
              r={(style.strokeWidth ?? DEFAULT_SCENE_STROKE_WIDTH) / 2}
              fill={style.color ?? DEFAULT_SCENE_COLOR}
              pointerEvents="none"
            />
          ) : null}
          {!drawing && !textDraft && selection.map((selectedElement) => (
            <SelectionChrome
              key={selectedElement.id}
              element={selectedElement}
              zoom={viewport.zoom}
              onHandlePointerDown={onHandlePointerDown}
              showHandles={selected.size === 1}
            />
          ))}
          {activeArrow?.type === 'arrow' && (
            <g pointerEvents="none" fill="#176bff" stroke="#fff" strokeWidth={2 / viewport.zoom}>
              {activeArrow.startBinding && <circle cx={activeArrow.x1} cy={activeArrow.y1} r={6 / viewport.zoom} />}
              {activeArrow.endBinding && <circle cx={activeArrow.x2} cy={activeArrow.y2} r={6 / viewport.zoom} />}
            </g>
          )}
        </g>
      </svg>
      {!drawing && !textDraft && !transformKind && selectedElement && (
        <DrawingStyleBar
          selection={selection}
          avoidTop={selectedElement.type === 'text' && selectedElement.y * viewport.zoom + viewport.y < 68}
          onChange={changeStyle}
        />
      )}
      {textDraft && canvasHost instanceof HTMLElement
        ? createPortal(
            <DrawingTextEditor
              key={textDraft.element.id}
              draft={textDraft}
              viewport={viewport}
              color={canvasInk(textDraft.element)}
              onChange={(text) => {
                // Keep the debounced workspace snapshot current even if the
                // editor is unmounted by a task switch without a blur event.
                if (text) upsertSceneElements([{ ...textDraft.element, text }]);
              }}
              onFinish={finishText}
            />,
            canvasHost,
          )
        : null}
    </>
  );
});

function ArrowMarker({ id, color }: { id: string; color: string }) {
  return (
    <marker
      id={`canvas-drawing-arrow-${id}`}
      markerWidth="8"
      markerHeight="8"
      refX="6.5"
      refY="4"
      orient="auto"
      markerUnits="strokeWidth"
    >
      <path d="M0,0 L8,4 L0,8 Z" fill={color} />
    </marker>
  );
}

function elementFromDraft(draft: Draft, id = cryptoRandomId()): CanvasSceneElement | null {
  if (draft.type === 'path') {
    if (draft.points.length < 2) {
      return null;
    }
    return {
      id,
      type: 'path',
      points: draft.points,
      color: defaultElementColor('path'),
      strokeWidth: DEFAULT_SCENE_STROKE_WIDTH,
    };
  }
  if (draft.type === 'arrow' || draft.type === 'line') {
    if (distance([draft.x1, draft.y1], [draft.x2, draft.y2]) < MIN_SHAPE_SIZE) {
      return null;
    }
    return {
      id,
      ...draft,
      color: defaultElementColor(draft.type),
      strokeWidth: DEFAULT_SCENE_STROKE_WIDTH,
    };
  }
  const box = boxFromCorners(draft.x1, draft.y1, draft.x2, draft.y2);
  if (box.width < MIN_SHAPE_SIZE || box.height < MIN_SHAPE_SIZE) {
    return null;
  }
  return {
    id,
    type: draft.type,
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    color: defaultElementColor(draft.type),
    strokeWidth: DEFAULT_SCENE_STROKE_WIDTH,
    fill: null,
  };
}

function SceneElementShape({
  element,
  selected,
  drawing,
  grabbing,
  onSelectElements,
  onPointerDown,
  onDoubleClick,
}: {
  element: CanvasSceneElement;
  selected: boolean;
  drawing: boolean;
  grabbing: boolean;
  onSelectElements?: DrawingLayerProps['onSelectElements'];
  onPointerDown: (event: ReactPointerEvent, id: string) => void;
  onDoubleClick: (event: ReactMouseEvent, element: CanvasSceneElement) => void;
}) {
  const layout = useMemo(() => element.type === 'text' ? drawingTextLayout(element) : null, [element]);
  const color = canvasInk(element);
  const strokeWidth = element.type === 'text' ? undefined : (element.strokeWidth ?? DEFAULT_SCENE_STROKE_WIDTH);
  const hitEvents =
    drawing ? 'none' : element.type === 'path' || element.type === 'arrow' || element.type === 'line' ? 'stroke' : 'auto';
  const testProps = {
    'data-testid': `canvas-drawing-element-${element.id}`,
    'data-selected': selected ? 'true' : 'false',
    className: `canvas-drawing-element${selected ? ' is-selected' : ''}`,
    pointerEvents: hitEvents as 'none' | 'stroke' | 'auto',
    style: drawing ? undefined : { cursor: grabbing ? 'grabbing' : 'grab' },
    onPointerDown: (event: ReactPointerEvent) => onPointerDown(event, element.id),
    onDoubleClick: (event: ReactMouseEvent) => onDoubleClick(event, element),
  };

  if (element.type === 'path') {
    return (
      <g>
        <path
          d={pathD(element.points)}
          fill="none"
          stroke="transparent"
          strokeWidth={Math.max(12, (strokeWidth ?? 2) + 8)}
          {...testProps}
        />
        <path
          d={pathD(element.points)}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          pointerEvents="none"
        />
      </g>
    );
  }
  if (element.type === 'arrow' || element.type === 'line') {
    return (
      <g>
        <line
          x1={element.x1}
          y1={element.y1}
          x2={element.x2}
          y2={element.y2}
          stroke="transparent"
          strokeWidth={Math.max(12, (strokeWidth ?? 2) + 8)}
          {...testProps}
        />
        <line
          x1={element.x1}
          y1={element.y1}
          x2={element.x2}
          y2={element.y2}
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          {...(element.type === 'arrow' ? { markerEnd: `url(#canvas-drawing-arrow-${element.id})` } : {})}
          pointerEvents="none"
        />
      </g>
    );
  }
  if (element.type === 'rect') {
    return (
      <rect
        x={element.x}
        y={element.y}
        width={element.width}
        height={element.height}
        fill={element.fill ?? 'transparent'}
        stroke={color}
        strokeWidth={strokeWidth}
        {...testProps}
      />
    );
  }
  if (element.type === 'ellipse') {
    return (
      <ellipse
        cx={element.x + element.width / 2}
        cy={element.y + element.height / 2}
        rx={Math.abs(element.width / 2)}
        ry={Math.abs(element.height / 2)}
        fill={element.fill ?? 'transparent'}
        stroke={color}
        strokeWidth={strokeWidth}
        {...testProps}
      />
    );
  }
  if (!layout) return null;
  return (
    <g
      {...testProps}
      tabIndex={drawing ? undefined : 0}
      aria-label={element.text}
      onFocus={() => onSelectElements?.([element.id], false)}
    >
      <rect x={element.x} y={element.y} width={layout.width} height={layout.height} fill="transparent" />
      <text
        fill={color}
        fontFamily={layout.family}
        fontSize={layout.fontSize}
        fontWeight={400}
        dominantBaseline="central"
        style={{ whiteSpace: 'pre', tabSize: 1 }}
        pointerEvents="none"
      >
        {layout.lines.map((line, index) => (
          <tspan key={index} x={element.x} y={element.y + (index + 0.5) * layout.lineHeight} unicodeBidi="isolate">{line}</tspan>
        ))}
      </text>
    </g>
  );
}

function SelectionChrome({
  element,
  zoom,
  onHandlePointerDown,
  showHandles,
}: {
  element: CanvasSceneElement;
  zoom: number;
  showHandles: boolean;
  onHandlePointerDown: (event: ReactPointerEvent, element: CanvasSceneElement, handle: TransformHandle) => void;
}) {
  const box = boundingBox(element);
  const size = handleWorldSize(zoom);
  const half = size / 2;
  const stroke = 1 / zoom;
  const width = Math.max(box.width, stroke);
  const height = Math.max(box.height, stroke);

  return (
    <g className="canvas-drawing-selection" pointerEvents="none">
      <rect
        x={box.x}
        y={box.y}
        width={width}
        height={height}
        fill="none"
        stroke="#176bff"
        strokeWidth={stroke}
        strokeDasharray={`${4 / zoom} ${3 / zoom}`}
        pointerEvents="none"
      />
      {showHandles && handlesFor(element).map((handle) => {
        const pos = handlePosition(element, handle);
        // At 35% zoom the handles can otherwise cover the entire first or last glyph.
        if (element.type === 'text') {
          pos.x += handle.endsWith('w') ? -half : half;
          pos.y += handle.startsWith('n') ? -half : half;
        }
        return (
          <rect
            key={handle}
            data-testid={`canvas-drawing-handle-${element.id}-${handle}`}
            x={pos.x - half}
            y={pos.y - half}
            width={size}
            height={size}
            fill="#fff"
            stroke="#176bff"
            strokeWidth={stroke}
            pointerEvents="auto"
            style={{ cursor: cursorForHandle(handle) }}
            onPointerDown={(event) => onHandlePointerDown(event, element, handle)}
          />
        );
      })}
    </g>
  );
}
