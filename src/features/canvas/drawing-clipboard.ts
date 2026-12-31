import { resolveArrowBindings } from '@/features/canvas/arrow-bindings';
import { isTypingTarget } from '@/features/canvas/clipboard-images';
import { cryptoRandomId } from '@/features/canvas/persist';
import { CANVAS_SCENE_VERSION, normalizeCanvasScene } from '@/features/canvas/scene';
import { moveSelection } from '@/features/canvas/scene-transform';
import { useCanvasStore } from '@/features/canvas/store/canvas-store';
import type { CanvasSceneElement } from '@/lib/types';

// Use native copy/paste events so the OS clipboard remains authoritative,
// including in WebViews which filter custom MIME types.
const PREFIX = 'workspace-plus:drawing:1:';
const OFFSET = 20;

export function hasDrawingFocus(pane: Element | null) {
  const active = document.activeElement;
  if (!pane || !active) return false;
  return active === pane ||
    (active instanceof SVGElement && pane.contains(active) && !!active.closest('.canvas-drawing-layer'));
}

function selectedElements() {
  const { scene, selectedElementIds } = useCanvasStore.getState();
  const ids = new Set(selectedElementIds);
  return scene.elements.filter((element) => ids.has(element.id));
}

function duplicate(elements: CanvasSceneElement[], offset: number) {
  const newIds = new Map(elements.map(({ id }) => [id, cryptoRandomId()]));
  return moveSelection(elements, offset, offset).map((element) => {
    element.id = newIds.get(element.id)!;
    if (element.type === 'arrow') {
      for (const key of ['startBinding', 'endBinding'] as const) {
        const binding = element[key];
        if (binding) element[key] = { ...binding, elementId: newIds.get(binding.elementId)! };
      }
    }
    return element;
  });
}

function readDrawing(text: string) {
  if (!text.startsWith(PREFIX)) return null;
  try {
    const data = JSON.parse(text.slice(PREFIX.length));
    if (typeof data?.copyId !== 'string' || !Array.isArray(data.elements)) return null;
    const { elements } = normalizeCanvasScene(data);
    const ids = new Set(elements.map((element) => element.id));
    if (!elements.length || ids.size !== data.elements.length) return null;
    return { copyId: data.copyId, elements };
  } catch {
    return null;
  }
}

export function drawingClipboard(hasFocus: () => boolean, select: (ids: string[]) => void) {
  let lastCopyId: string | undefined;
  let pasteCount = 0;

  function enabled(event: Event) {
    return !event.defaultPrevented && !isTypingTarget(event.target) && hasFocus()
      && useCanvasStore.getState().drawingTool === 'select'
      && !document.querySelector('[role=dialog], [role=alertdialog], dialog[open]');
  }

  function insert(elements: CanvasSceneElement[], offset: number) {
    const copies = duplicate(elements, offset);
    useCanvasStore.getState().upsertSceneElements(copies);
    select(copies.map((element) => element.id));
  }

  // WebKit queries these events to enable Edit menu commands for a
  // non-editable selection such as SVG drawings.
  function enableCommand(event: Event) {
    if (!enabled(event)) return;
    if (event.type === 'beforepaste' || useCanvasStore.getState().selectedElementIds.length) {
      event.preventDefault();
    }
  }

  function onCopy(event: ClipboardEvent) {
    if (!enabled(event) || !event.clipboardData) return;
    const elements = selectedElements();
    if (!elements.length) return;
    const payload = JSON.stringify({
      copyId: cryptoRandomId(),
      version: CANVAS_SCENE_VERSION,
      elements: resolveArrowBindings(elements),
    });
    event.clipboardData.setData('text/plain', PREFIX + payload);
    event.preventDefault();
  }

  function pasteDrawing(event: ClipboardEvent) {
    if (!enabled(event)) return false;
    const data = readDrawing(event.clipboardData?.getData?.('text/plain') ?? '');
    if (!data) return false;
    event.preventDefault();
    pasteCount = data.copyId === lastCopyId ? pasteCount + 1 : 1;
    lastCopyId = data.copyId;
    insert(data.elements, OFFSET * pasteCount);
    return true;
  }

  function onDuplicate(event: KeyboardEvent) {
    if (event.key.toLowerCase() !== 'd' || event.metaKey === event.ctrlKey || event.altKey ||
        event.shiftKey || event.isComposing || !enabled(event)) return;
    const elements = selectedElements();
    if (!elements.length) return;
    event.preventDefault();
    if (!event.repeat) insert(elements, OFFSET);
  }

  return { enableCommand, onCopy, pasteDrawing, onDuplicate };
}
