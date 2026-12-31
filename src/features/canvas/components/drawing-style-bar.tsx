import { ALargeSmall, AlignLeft, CircleSlash, PaintBucket, PenLine } from 'lucide-react';

import type { CanvasFontFamily, CanvasSceneElement } from '@/lib/types';
import type { DrawingStyle } from '../drawing-style';
import { DEFAULT_SCENE_FONT_SIZE, DEFAULT_SCENE_STROKE_WIDTH, inkColor } from '../scene';

type DrawingStyleBarProps = {
  selection: CanvasSceneElement[];
  avoidTop: boolean;
  onChange: (patch: DrawingStyle) => void;
};

function SizePicker({ value, label, sizes, onChange }: {
  value: number;
  label: string;
  sizes: number[];
  onChange: (value: number) => void;
}) {
  const options = sizes.includes(value) ? sizes : [...sizes, value].sort((a, b) => a - b);
  return (
    <select aria-label={label} value={value} onChange={(event) => onChange(Number(event.target.value))}>
      {options.map((size) => <option key={size} value={size}>{Number(size.toFixed(2))} px</option>)}
    </select>
  );
}

export function DrawingStyleBar({ selection, avoidTop, onChange }: DrawingStyleBarProps) {
  const first = selection[0];
  if (!first) return null;
  const textOnly = selection.every((item) => item.type === 'text');
  const shapesOnly = selection.every((item) => item.type === 'rect' || item.type === 'ellipse');
  const colorLabel = textOnly ? '文字颜色' : selection.some((item) => item.type === 'text') ? '颜色' : '描边色';
  const color = inkColor(first);
  const noFill = shapesOnly && selection.every((item) => !item.fill);
  return (
    <div
      className="studio-glass drawing-style-bar nodrag nopan nowheel"
      data-avoid-top={avoidTop}
      role="group"
      aria-label="绘图属性"
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <label title={colorLabel}>
        <PenLine size={15} />
        <input type="color" aria-label={colorLabel} value={color} onChange={(event) => onChange({ color: event.target.value })} />
      </label>
      {first.type !== 'text' && selection.every((item) => item.type !== 'text') && (
        <label title="线宽">
          <AlignLeft size={15} />
          <SizePicker
            label="线宽"
            sizes={[1, 2, 3, 4, 6, 8, 12]}
            value={first.strokeWidth ?? DEFAULT_SCENE_STROKE_WIDTH}
            onChange={(strokeWidth) => onChange({ strokeWidth })}
          />
        </label>
      )}
      {shapesOnly && (first.type === 'rect' || first.type === 'ellipse') && (
        <>
          <i />
          <label title="填充色">
            <PaintBucket size={15} />
            <input
              type="color"
              aria-label="填充色"
              value={first.fill ?? '#bfdbfe'}
              onChange={(event) => onChange({ fill: event.target.value })}
            />
          </label>
          <button
            type="button"
            title="无填充"
            aria-label="无填充"
            aria-pressed={noFill}
            onClick={() => onChange({ fill: noFill ? '#bfdbfe' : null })}
          >
            <CircleSlash size={16} />
          </button>
        </>
      )}
      {textOnly && first.type === 'text' && (
        <>
          <i />
          <select
            title="字体"
            aria-label="字体"
            value={first.fontFamily ?? 'sans'}
            onChange={(event) => onChange({ fontFamily: event.target.value as CanvasFontFamily })}
          >
            <option value="hand">手写</option>
            <option value="sans">无衬线</option>
            <option value="serif">衬线</option>
            <option value="mono">等宽</option>
          </select>
          <label title="字号">
            <ALargeSmall size={17} />
            <SizePicker
              label="字号"
              sizes={[10, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64, 96]}
              value={first.fontSize ?? DEFAULT_SCENE_FONT_SIZE}
              onChange={(fontSize) => onChange({ fontSize })}
            />
          </label>
        </>
      )}
    </div>
  );
}
