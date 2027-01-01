import { Camera, ImageOff, X } from 'lucide-react';
import { NodeResizer, type Node, type NodeProps } from '@xyflow/react';

import { useTranslation } from '@/lib/i18n';
import { CanvasNodeHandles } from '@/features/canvas/components/canvas-node-handles';
import type { CanvasFlowData } from '@/features/canvas/persist';
import { useCanvasStore } from '@/features/canvas/store/canvas-store';
import { cn } from '@/lib/cn';

export function ImageCardNode({ id, data, selected }: NodeProps<Node<CanvasFlowData>>) {
  const t = useTranslation();
  const deleteNodes = useCanvasStore((state) => state.deleteNodes);
  const missing = data.imageMissing || !data.imageUrl;

  return (
    <div className="studio-image relative h-full w-full" data-testid={`canvas-image-node-${id}`}>
      <NodeResizer minWidth={120} minHeight={90} isVisible={selected} />
      <div className={cn(
        'grid h-full w-full place-items-center overflow-hidden rounded-[18px] border border-border bg-card shadow-md',
        selected && 'ring-2 ring-ring',
      )}>
        {missing ? (
          <div
            className="flex flex-col items-center gap-1 px-3 text-center text-xs text-muted-foreground"
            data-testid={`image-missing-${id}`}
          >
            <ImageOff size={18} />
            {t('图片缺失或无法加载')}
          </div>
        ) : (
          <img
            src={data.imageUrl}
            alt={data.title ?? t('白板图片')}
            className="pointer-events-none h-full min-h-0 w-full min-w-0 object-contain"
          />
        )}
        <div className="absolute right-3 bottom-3 flex max-w-[85%] items-center gap-1.5 rounded-full border border-white/50 bg-black/45 px-3 py-1 text-xs font-medium text-white backdrop-blur-md">
          <Camera size={14} className="shrink-0" />
          <span className="truncate">{data.title ?? t('图片')}</span>
        </div>
        {selected && (
          <button
            type="button"
            className="nodrag absolute top-3 right-3 grid size-7 place-items-center rounded-full bg-black/45 text-white"
            data-testid={`delete-canvas-node-${id}`}
            aria-label={t('删除图片')}
            onClick={() => deleteNodes([id])}
          >
            <X size={15} />
          </button>
        )}
      </div>
      <CanvasNodeHandles nodeId={id} />
    </div>
  );
}
