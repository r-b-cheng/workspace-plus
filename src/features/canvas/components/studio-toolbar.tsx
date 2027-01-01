import {
  ArrowUpRight, Circle, EllipsisVertical, FilePlus2, Focus, Hand, ImagePlus, LayoutGrid,
  ListChecks, Maximize, Minus, MousePointer2, Pencil, Shapes, Square, StickyNote, Type, Undo2,
} from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type KeyboardEvent as ReactKeyEvent } from 'react';

import { useTranslation } from '@/lib/i18n';
import type { CanvasDrawingTool } from '@/lib/types';
import { isTypingTarget } from '../clipboard-images';
import { useCanvasStore } from '../store/canvas-store';
import { ExcalidrawFiles } from './excalidraw-files';

type ToolbarProps = {
  disabled: boolean;
  count: number;
  canUndo: boolean;
  hand: boolean;
  onHand: (hand: boolean) => void;
  onCreate: (kind: 'sticky' | 'todo' | 'markdown') => void;
  onImages: (files: File[]) => void;
  onLayout: (undo: boolean) => void;
  onReset: () => void;
  onFit: () => void;
};

const shapes = [
  ['arrow', '箭头', ArrowUpRight],
  ['line', '直线', Minus],
  ['rect', '矩形', Square],
  ['ellipse', '椭圆', Circle],
] as const;

// Only number persistent modes. Card and image buttons immediately create or import content.
const numberedTools = ['select', 'hand', 'pen', 'text', ...shapes.map(([name]) => name)] as const;
const toolNumbers = new Map<string, string>(numberedTools.map((name, index) => [name, String(index + 1)]));
const shapeRange = `${toolNumbers.get(shapes[0][0])}–${numberedTools.length}`;

export function StudioToolbar({
  disabled, count, canUndo, hand, onHand, onCreate, onImages, onLayout, onReset, onFit,
}: ToolbarProps) {
  const t = useTranslation();
  const tool = useCanvasStore((state) => state.drawingTool);
  const setTool = useCanvasStore((state) => state.setDrawingTool);
  const workspaceId = useCanvasStore(state => disabled ? null : state.workspaceId);
  const [menu, setMenu] = useState<'more' | 'shapes' | 'files' | null>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  function choose(next: CanvasDrawingTool | 'hand') {
    onHand(next === 'hand');
    if (next === 'hand') useCanvasStore.getState().setSelectedElementIds([]);
    setTool(next === 'hand' ? 'select' : next);
  }

  function closeMenu() {
    toolbar.current?.querySelector<HTMLButtonElement>('[aria-expanded=true]')?.focus();
    setMenu(null);
  }

  useEffect(() => {
    if (!menu) return;
    const root = toolbar.current;
    root?.querySelector<HTMLButtonElement>('[role=menuitem]:enabled')?.focus();
    function dismiss(event: Event) {
      if (!root?.contains(event.target as Node)) setMenu(null);
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [menu]);

  useEffect(() => {
    if (disabled) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat || event.altKey ||
          isTypingTarget(event.target) || document.querySelector('[role=dialog], [role=alertdialog], dialog[open], .react-flow__node.dragging')) return;
      const key = event.key.toLowerCase();
      if (event.metaKey || event.ctrlKey) {
        if (!event.shiftKey || key !== 'k' || event.metaKey === event.ctrlKey) return;
        event.preventDefault();
        closeMenu();
        onLayout(false);
        return;
      }
      if (event.shiftKey) return;
      const numberedTool = numberedTools[Number(key) - 1];
      if (key === '0') {
        closeMenu();
        onReset();
      } else if (menu) {
        return;
      } else if (numberedTool) {
        if (document.querySelector('[aria-expanded=true][aria-controls]')) return;
        choose(numberedTool);
      } else if (key === 'n') {
        onCreate('sticky');
      } else if (key === 'v' || key === 'escape') {
        choose('select');
      } else if (key === 'h') {
        choose('hand');
      } else if (key === 'p') {
        choose('pen');
      } else if (key === 't') {
        choose('text');
      } else {
        return;
      }
      event.preventDefault();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  function onMenuKey(event: ReactKeyEvent<HTMLDivElement>) {
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const entries = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=menuitem]:enabled')];
    const index = entries.indexOf(document.activeElement as HTMLButtonElement);
    let next = index + (event.key === 'ArrowUp' ? -1 : 1);
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = entries.length - 1;
    entries[(next + entries.length) % entries.length]?.focus();
  }

  const active = hand ? 'hand' : tool;
  const shape = shapes.find(([name]) => name === active);
  const actions = [
    { id: 'select', label: t('选择'), icon: MousePointer2, key: 'V', pressed: active === 'select', run: () => choose('select') },
    { id: 'hand', label: t('抓手'), icon: Hand, key: 'H', pressed: hand, run: () => choose('hand') },
    { id: 'pen', label: t('画笔'), icon: Pencil, key: 'P', pressed: active === 'pen', run: () => choose('pen') },
    { id: 'sticky', label: t('添加便签'), icon: StickyNote, key: 'N', run: () => onCreate('sticky') },
    { id: 'todo', label: t('添加清单'), icon: ListChecks, run: () => onCreate('todo') },
    { id: 'text', label: t('文本'), icon: Type, key: 'T', pressed: active === 'text', run: () => choose('text') },
    {
      id: 'shapes', label: t('形状'), icon: shape?.[2] ?? Shapes, pressed: !!shape,
      run: () => setMenu(menu === 'shapes' ? null : 'shapes'),
    },
    { id: 'markdown', label: t('新建 Markdown'), icon: FilePlus2, run: () => onCreate('markdown') },
    { id: 'image', label: t('插入图片'), icon: ImagePlus, run: () => fileInput.current?.click() },
  ];
  const shapeHints = shapes.map(([name, label]) => `${t(label)} (${toolNumbers.get(name)})`).join(' · ');
  const shapeNumber = shape ? toolNumbers.get(shape[0]) : shapeRange;
  return (
    <div
      className="studio-toolbar studio-glass"
      role="group"
      aria-label={t('画布工具')}
      data-testid="canvas-drawing-tools"
      ref={toolbar}
      onKeyDownCapture={(event) => {
        if (event.key === 'Delete' || event.key === 'Backspace') {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onClick={(event) => {
        if (!(event.target as Element).closest('[aria-haspopup]')) setMenu(null);
      }}
    >
      {actions.map(({ id, label, key, icon: Icon, pressed, run }) => {
        const digit = toolNumbers.get(id);
        const hint = id === 'shapes' ? shapeNumber : digit;
        const shortcuts = [digit, key].filter(Boolean);
        const title = shortcuts.length ? `${label} (${shortcuts.join(' / ')})` : label;
        return (
          <Fragment key={id}>
            {id === 'pen' && <i />}
            <button
              type="button"
              disabled={disabled}
              aria-pressed={pressed}
              aria-label={label}
              title={id === 'shapes' ? shapeHints : title}
              aria-keyshortcuts={shortcuts.join(' ') || undefined}
              aria-haspopup={id === 'shapes' ? 'menu' : undefined}
              aria-expanded={id === 'shapes' ? menu === 'shapes' : undefined}
              data-testid={id === 'markdown' ? 'create-markdown-card-button' : `canvas-tool-${id}`}
              onClick={run}
            >
              <Icon />
              {hint && <kbd aria-hidden>{hint}</kbd>}
            </button>
          </Fragment>
        );
      })}
      <i />
      <ExcalidrawFiles
        key={workspaceId}
        workspaceId={workspaceId}
        open={menu === 'files' && !!workspaceId}
        onToggle={() => setMenu(menu === 'files' ? null : 'files')}
        onClose={closeMenu}
        onMenuKey={onMenuKey}
        onImported={() => {
          onHand(false);
          onFit();
        }}
      />
      <button
        type="button"
        aria-label={t('白板更多操作')}
        title={t('更多操作')}
        aria-haspopup="menu"
        aria-expanded={menu === 'more'}
        data-testid="whiteboard-more-button"
        disabled={disabled}
        onClick={() => setMenu(menu === 'more' ? null : 'more')}
      >
        <EllipsisVertical strokeWidth={3} />
      </button>
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        multiple
        hidden
        data-testid="whiteboard-add-image-input"
        onChange={(event) => {
          const files = [...(event.currentTarget.files ?? [])].filter((file) => file.type.startsWith('image/'));
          event.currentTarget.value = '';
          if (files.length) onImages(files);
        }}
      />
      {menu && menu !== 'files' && !disabled && (
        <div
          className="studio-menu studio-glass"
          role="menu"
          aria-label={menu === 'more' ? t('更多操作') : t('形状')}
          onKeyDown={onMenuKey}
          onClick={(event) => {
            if ((event.target as Element).closest('[role=menuitem]')) closeMenu();
          }}
        >
          {menu === 'more' ? (
            <>
              <span>{t('当前任务 · 关联资源')} {count}</span>
              <button type="button" role="menuitem" disabled={!count} aria-keyshortcuts="Meta+Shift+K" onClick={() => onLayout(false)}>
                <LayoutGrid />{t('整理资源卡片')}<kbd aria-hidden>⇧⌘K</kbd>
              </button>
              <button type="button" role="menuitem" disabled={!canUndo} onClick={() => onLayout(true)}>
                <Undo2 />{t('撤销上次整理')}
              </button>
              <hr />
              <span>{t('画布视图')}</span>
              <button type="button" role="menuitem" aria-keyshortcuts="0" onClick={onReset}>
                <Focus />{t('重置视图')}<kbd aria-hidden>0</kbd>
              </button>
              <button type="button" role="menuitem" data-testid="whiteboard-fit-view" onClick={onFit}><Maximize />{t('适应画布')}</button>
              <button type="button" role="menuitem" data-testid="whiteboard-add-image" onClick={() => fileInput.current?.click()}><ImagePlus />{t('添加图片')}</button>
            </>
          ) : shapes.map(([name, label, Icon]) => (
            <button
              key={name}
              type="button"
              role="menuitem"
              aria-keyshortcuts={toolNumbers.get(name)}
              data-testid={`canvas-tool-${name}`}
              onClick={() => choose(name)}
            >
              <Icon />{t(label)}<kbd aria-hidden>{toolNumbers.get(name)}</kbd>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
