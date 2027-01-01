import { useStore, type Viewport } from '@xyflow/react';
import { useLayoutEffect, useRef, useState } from 'react';

import { useTranslation } from '@/lib/i18n';
import type { CanvasSceneTextElement } from '@/lib/types';
import { drawingTextLayout } from '../drawing-text';

export type TextDraft = {
  element: CanvasSceneTextElement;
  caret: number;
};

type TextEditorProps = {
  draft: TextDraft;
  viewport: Viewport;
  color: string;
  onChange: (text: string) => void;
  onFinish: (text: string, returnFocus: boolean) => void;
};

// Keep the origin in place until even a single line would be clipped.
// Beyond that, scroll the textarea without changing the saved coordinates.
function editorAxis(origin: number, extent: number, minimum: number, available: number, zoom: number) {
  if (!available) return { position: origin, size: extent };
  const position = Math.max(4, Math.min(origin, available - minimum * zoom - 4));
  return { position, size: Math.min(extent, Math.max(1, (available - position - 4) / zoom)) };
}

export function DrawingTextEditor({ draft, viewport, color, onChange, onFinish }: TextEditorProps) {
  const t = useTranslation();
  const input = useRef<HTMLTextAreaElement>(null);
  const returnFocus = useRef(false);
  const opening = useRef(true);
  const { element, caret } = draft;
  const [text, setText] = useState(element.text);
  const layout = drawingTextLayout({ ...element, text });
  const width = useStore((state) => state.width);
  const height = useStore((state) => state.height);
  const { zoom, x, y } = viewport;
  const minWidth = layout.fontSize * 4;
  const horizontal = editorAxis(element.x * zoom + x, Math.max(minWidth, Math.ceil(layout.width) + 3), minWidth, width, zoom);
  const vertical = editorAxis(element.y * zoom + y, layout.height, layout.lineHeight, height, zoom);

  useLayoutEffect(() => {
    const editor = input.current;
    if (!editor) return;
    editor.focus({ preventScroll: true });
    editor.setSelectionRange(caret, caret);
    // WebKit can blur a newly focused textarea during the opening click.
    const frame = requestAnimationFrame(() => {
      if (opening.current && document.activeElement !== editor) editor.focus({ preventScroll: true });
      opening.current = false;
    });
    // Canvas drag handlers cancel the browser's normal focus change.
    function blurOutside(event: PointerEvent) {
      opening.current = false;
      if (event.target !== editor) editor?.blur();
    }
    document.addEventListener('pointerdown', blurOutside, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', blurOutside, true);
    };
  }, [caret]);

  return (
    <textarea
      ref={input}
      data-testid="canvas-drawing-text-input"
      className="canvas-drawing-text-input nodrag nopan nowheel"
      aria-label={t('编辑绘图文字')}
      title={t('Enter 换行，Esc 完成编辑')}
      wrap="off"
      defaultValue={element.text}
      style={{
        left: horizontal.position,
        top: vertical.position,
        transform: `scale(${zoom})`,
        width: horizontal.size,
        height: vertical.size,
        fontFamily: layout.family,
        fontSize: layout.fontSize,
        lineHeight: `${layout.lineHeight}px`,
        color,
      }}
      onChange={(event) => {
        opening.current = false;
        setText(event.target.value);
        onChange(event.target.value);
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onBlur={(event) => {
        if (!opening.current) onFinish(event.target.value, returnFocus.current);
      }}
      onKeyDown={(event) => {
        opening.current = false;
        event.stopPropagation();
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        if (event.key === 'Escape' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey))) {
          event.preventDefault();
          returnFocus.current = true;
          event.currentTarget.blur();
        }
      }}
    />
  );
}
