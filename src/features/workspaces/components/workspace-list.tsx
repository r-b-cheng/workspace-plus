import { WorkspaceListItem } from '@/features/workspaces/components/workspace-list-item';
import type { Workspace } from '@/lib/types';
import { DEFAULT_WORKSPACE_COLOR } from '@/lib/workspace-colors';

type WorkspaceListProps = {
  workspaces: Workspace[];
  selectedWorkspaceId: string | null;
  compact?: boolean;
  onSelect: (workspaceId: string) => void;
  onRename: (workspaceId: string) => void;
  onDelete: (workspaceId: string) => void;
};

export function WorkspaceList({
  workspaces,
  selectedWorkspaceId,
  compact = false,
  onSelect,
  onRename,
  onDelete,
}: WorkspaceListProps) {
  if (compact) {
    return (
      <div className="grid justify-items-center gap-2.5 py-1">
        {workspaces.map((workspace) => (
          <button
            key={workspace.id}
            type="button"
            className="size-10 rounded-[10px] font-semibold text-white ring-primary ring-offset-2 aria-[current=true]:ring-2"
            style={{ backgroundColor: workspace.color ?? DEFAULT_WORKSPACE_COLOR }}
            aria-label={workspace.name}
            aria-current={workspace.id === selectedWorkspaceId}
            title={workspace.name}
            data-testid={`workspace-list-item-${workspace.id}`}
            onClick={() => onSelect(workspace.id)}
          >
            {Array.from(workspace.name)[0]}
          </button>
        ))}
      </div>
    );
  }

  if (workspaces.length === 0) {
    return <p className="px-1 text-sm text-muted-foreground">还没有工作区，先新建一个。</p>;
  }

  return (
    <div className="grid gap-2.5 pr-2">
      {workspaces.map((workspace) => (
        <WorkspaceListItem
          key={workspace.id}
          workspace={workspace}
          selected={workspace.id === selectedWorkspaceId}
          onSelect={onSelect}
          onRename={onRename}
          onDelete={onDelete}
        />
      ))}
    </div>
  );
}
