import { Plus, SlidersHorizontal } from 'lucide-react';

import { useTranslation } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { WorkspaceList } from '@/features/workspaces/components/workspace-list';
import { cn } from '@/lib/cn';
import type { Workspace } from '@/lib/types';

type WorkspaceSidebarProps = {
  workspaces: Workspace[];
  selectedWorkspaceId: string | null;
  onCreate: () => void;
  onSelect: (workspaceId: string) => void;
  onSettings: () => void;
};

export function WorkspaceSidebar({
  workspaces,
  selectedWorkspaceId,
  onCreate,
  onSelect,
  onSettings,
}: WorkspaceSidebarProps) {
  const t = useTranslation();
  return (
    <aside
      aria-label={t('工作区')}
      data-testid="workspace-sidebar"
      className={cn(
        'glass z-10 my-2.5 ml-2.5 flex w-[88px] shrink-0 flex-col items-center rounded-[22px] px-[6px] py-3',
        'max-[1050px]:w-[76px] max-[1050px]:px-[3px]',
        '[--glass:linear-gradient(168deg,#cce6ff,#e6f2ff_18%,#c3d8fc_32%,#eee6f3_46%,#d6e7fc_60%,#c0dafd)]',
        'dark:[--glass:linear-gradient(168deg,#263d5d,#304662_18%,#1d335a_32%,#403f54_46%,#263958_60%,#172e51)]',
      )}
    >
      <WorkspaceList workspaces={workspaces} selectedWorkspaceId={selectedWorkspaceId} onSelect={onSelect} />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="mt-1 rounded-full"
        data-testid="create-workspace-button"
        aria-label={t('新建工作区')}
        title={t('新建工作区')}
        onClick={onCreate}
      >
        <Plus className="size-[22px]" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="mt-auto rounded-full"
        data-testid="workspace-settings-button"
        title={t('设置')}
        onClick={onSettings}
      >
        <SlidersHorizontal className="size-5" />
        <span className="sr-only">{t('设置')}</span>
      </Button>
    </aside>
  );
}
