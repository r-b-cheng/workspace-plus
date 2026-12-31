import { NodeResizer, type NodeProps } from '@xyflow/react';
import { Check, Plus, X } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';

import type { CanvasFlowNode } from '../persist';
import { useCanvasStore } from '../store/canvas-store';
import { CanvasNodeHandles } from './canvas-node-handles';

const editClass = 'nodrag nowheel nopan min-w-0 bg-transparent outline-none';

export function StudioCardNode({ id, data, selected }: NodeProps<CanvasFlowNode>) {
  const update = useCanvasStore((state) => state.updateNodeFields);
  const remove = useCanvasStore((state) => state.deleteNodes);
  const sticky = data.nodeType === 'sticky';
  const name = sticky ? '便签' : '清单';
  const content = data.contentMarkdown ?? '';
  const lines = !sticky && content ? content.split('\n') : [];
  const items = lines.map((line) => ({
    done: line.startsWith('- [x] '),
    text: line.replace(/^- \[[ x]\] /, ''),
  }));
  const list = useRef<HTMLDivElement>(null);
  const focusNewItem = useRef(false);
  useLayoutEffect(() => {
    if (focusNewItem.current) {
      list.current?.querySelector<HTMLInputElement>(':scope > div:last-of-type input[type=text]')?.focus();
      focusNewItem.current = false;
    }
  }, [items.length]);
  function saveItems(next: typeof items) {
    const contentMarkdown = next.map(({ done, text }) => `- [${done ? 'x' : ' '}] ${text}`).join('\n');
    update(id, { contentMarkdown });
  }
  function addItem() {
    focusNewItem.current = true;
    saveItems([...items, { text: '', done: false }]);
  }

  return (
    <div className="studio-card" data-kind={data.nodeType} data-selected={selected} data-testid={`canvas-${data.nodeType}-node-${id}`}>
      <NodeResizer minWidth={210} minHeight={136} isVisible={selected} />
      <div className="flex items-center gap-2">
        <input
          className={`${editClass} flex-1`}
          style={{ fontSize: 18, fontWeight: 640 }}
          aria-label={`${name}标题`}
          value={data.title ?? ''}
          placeholder={name}
          onChange={(event) => update(id, { title: event.target.value })}
        />
        {!sticky && <span className="text-sm text-muted-foreground">{items.filter((item) => item.done).length} / {items.length}</span>}
      </div>
      {sticky ? (
        <textarea
          className={`${editClass} min-h-0 flex-1 resize-none leading-relaxed`}
          aria-label="便签内容"
          placeholder="写点什么…"
          value={content}
          onChange={(event) => update(id, { contentMarkdown: event.target.value })}
        />
      ) : (
        <div ref={list} className="nodrag nowheel nopan min-h-0 flex-1 overflow-auto">
          {items.map((item, index) => (
            <div key={index} className="group flex items-center gap-2.5 py-1" data-done={item.done}>
              <button
                type="button"
                className="studio-check"
                role="checkbox"
                aria-label={`完成第 ${index + 1} 项`}
                aria-checked={item.done}
                onClick={() => saveItems(items.map((row, i) => i === index ? { ...row, done: !row.done } : row))}
              >
                {item.done && <Check size={13} strokeWidth={3} />}
              </button>
              <input
                type="text"
                className={`${editClass} flex-1 group-data-[done=true]:text-muted-foreground group-data-[done=true]:line-through`}
                aria-label={`清单第 ${index + 1} 项`}
                placeholder="待办事项"
                value={item.text}
                onChange={(event) => saveItems(items.map((row, i) => i === index ? { ...row, text: event.target.value } : row))}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) addItem();
                }}
              />
              <button
                type="button"
                className="text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                aria-label={`删除第 ${index + 1} 项`}
                onClick={() => saveItems(items.filter((_, i) => i !== index))}
              >
                <X size={14} />
              </button>
            </div>
          ))}
          <button type="button" className="flex items-center gap-1 py-1 text-sm text-muted-foreground" onClick={addItem}>
            <Plus size={15} /> 添加一项
          </button>
        </div>
      )}
      <button type="button" className="nodrag studio-remove" aria-label={`删除${name}`} onClick={() => remove([id])}>
        <X size={14} />
      </button>
      <CanvasNodeHandles nodeId={id} />
    </div>
  );
}
