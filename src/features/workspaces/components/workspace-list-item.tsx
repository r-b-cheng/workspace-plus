import { BookOpen, CodeXml, LayoutGrid, Mountain, Palette, Shapes } from 'lucide-react';
import { useEffect, useRef } from 'react';

import { cn } from '@/lib/cn';
import type { Workspace } from '@/lib/types';
import { WORKSPACE_COLOR_PALETTE } from '@/lib/workspace-colors';

type WorkspaceListItemProps = {
  workspace: Workspace;
  selected: boolean;
  onSelect: (workspaceId: string) => void;
};

const workspaceIcons = [Mountain, Palette, CodeXml, BookOpen, LayoutGrid, Shapes];

export function WorkspaceListItem({ workspace, selected, onSelect }: WorkspaceListItemProps) {
  const button = useRef<HTMLButtonElement>(null);
  const colorIndex = WORKSPACE_COLOR_PALETTE.findIndex((color) => color === workspace.color);
  const Icon = workspaceIcons[colorIndex] ?? LayoutGrid;

  useEffect(() => {
    if (selected) {
      button.current?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [selected]);

  return (
    <button
      ref={button}
      type="button"
      className={cn(
        'flex w-full min-w-0 flex-col items-center gap-1.5 rounded-2xl py-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-ring',
        selected
          ? 'bg-white/85 font-semibold text-[#075cc7] shadow-sm ring-1 ring-black/5 dark:bg-[#0e2c58]/80 dark:text-[#aeceff] dark:ring-white/15'
          : 'hover:bg-white/40 dark:hover:bg-white/10',
      )}
      aria-current={selected}
      aria-label={workspace.name}
      title={workspace.name}
      data-testid={`workspace-list-item-${workspace.id}`}
      onClick={() => onSelect(workspace.id)}
    >
      <span className="relative">
        <Icon aria-hidden="true" size={24} strokeWidth={1.85} />
        {workspace.color && (
          <span
            className="absolute -right-2.5 top-0 size-1.5 rounded-full ring-1 ring-white/60"
            style={{ backgroundColor: workspace.color }}
          />
        )}
      </span>
      <span className="max-w-full truncate px-1 leading-[17px]">{workspace.name}</span>
    </button>
  );
}
