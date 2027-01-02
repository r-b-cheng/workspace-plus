import { useState } from 'react';
import { NodeResizer, type Node, type NodeProps } from '@xyflow/react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { useTranslation } from '@/lib/i18n';
import { CanvasNodeHandles } from '@/features/canvas/components/canvas-node-handles';
import { MarkdownEditor } from '@/features/canvas/components/markdown-editor';
import {
  MARKDOWN_FONT_SIZES,
  parseMarkdownFontSize,
  type CanvasFlowData,
} from '@/features/canvas/persist';
import { useCanvasStore } from '@/features/canvas/store/canvas-store';
import { cn } from '@/lib/cn';

export function MarkdownCardNode({ id, data, selected }: NodeProps<Node<CanvasFlowData>>) {
  const t = useTranslation();
  const [editing, setEditing] = useState(false);
  const updateNodeFields = useCanvasStore((state) => state.updateNodeFields);
  const setMarkdownFontSize = useCanvasStore((state) => state.setMarkdownFontSize);
  const deleteNodes = useCanvasStore((state) => state.deleteNodes);
  const fontSize = parseMarkdownFontSize(data.metadataJson);

  return (
    <div className="relative h-full w-full" data-testid={`canvas-markdown-node-${id}`}>
      <div
        className={cn(
          'flex h-full w-full flex-col overflow-hidden rounded-[10px] border border-border shadow-sm',
          data.color ? 'bg-[#fffef6]' : 'bg-card text-card-foreground',
          selected && 'ring-2 ring-ring',
        )}
        style={data.color ? { background: data.color } : undefined}
      >
        <NodeResizer minWidth={180} minHeight={120} isVisible={selected} />
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-2.5 py-1.5">
          <span className="truncate text-xs font-medium text-muted-foreground">{data.title ?? 'Markdown'}</span>
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-1">
            <select
              className="nodrag nowheel nopan rounded border-0 bg-transparent px-1 py-0.5 text-xs text-muted-foreground"
              aria-label={t('字号')}
              data-testid={`markdown-font-size-${id}`}
              value={fontSize}
              onPointerDown={(event) => event.stopPropagation()}
              onChange={(event) => setMarkdownFontSize(id, Number(event.target.value))}
            >
              {MARKDOWN_FONT_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="nodrag rounded px-1.5 py-0.5 text-xs text-primary hover:bg-accent"
              data-testid={`markdown-toggle-${id}`}
              onClick={() => setEditing((value) => !value)}
            >
              {editing ? t('预览') : t('编辑')}
            </button>
            {selected ? (
              <button
                type="button"
                className="nodrag rounded px-1.5 py-0.5 text-xs text-destructive hover:bg-destructive/10"
                data-testid={`delete-canvas-node-${id}`}
                onClick={() => deleteNodes([id])}
              >
                {t('删除')}
              </button>
            ) : null}
          </div>
        </div>
        <div className="nowheel min-h-0 flex-1 overflow-auto overscroll-contain p-2">
          {editing ? (
            <MarkdownEditor
              value={data.contentMarkdown ?? ''}
              fontSize={fontSize}
              onChange={(contentMarkdown) => updateNodeFields(id, { contentMarkdown })}
              onEscape={() => setEditing(false)}
            />
          ) : (
            <div
              className="canvas-markdown-preview min-h-full"
              style={{ fontSize }}
              data-testid={`markdown-preview-${id}`}
              onDoubleClick={() => setEditing(true)}
            >
              {data.contentMarkdown?.trim() ? (
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{data.contentMarkdown}</ReactMarkdown>
              ) : (
                <p className="m-0 text-muted-foreground">{t('双击编辑 Markdown')}</p>
              )}
            </div>
          )}
        </div>
      </div>
      <CanvasNodeHandles nodeId={id} />
    </div>
  );
}
