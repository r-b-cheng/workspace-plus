import { useTranslation } from '@/lib/i18n';
import { WorkspaceListItem } from '@/features/workspaces/components/workspace-list-item';
import type { Workspace } from '@/lib/types';

type WorkspaceListProps = {
  workspaces: Workspace[];
  selectedWorkspaceId: string | null;
  onSelect: (workspaceId: string) => void;
};

export function WorkspaceList({ workspaces, selectedWorkspaceId, onSelect }: WorkspaceListProps) {
  const t = useTranslation();
  return (
    <nav
      aria-label={t('工作区列表')}
      className="grid min-h-0 w-full gap-1.5 overflow-y-auto overscroll-contain p-0.5 [scrollbar-width:none]"
    >
      {workspaces.map((workspace) => (
        <WorkspaceListItem
          key={workspace.id}
          workspace={workspace}
          selected={workspace.id === selectedWorkspaceId}
          onSelect={onSelect}
        />
      ))}
    </nav>
  );
}
