import { Check, ChevronDown, Paperclip, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { useTranslation } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import type { Workspace } from '@/lib/types';
import { DEFAULT_WORKSPACE_COLOR } from '@/lib/workspace-colors';

type WorkspaceMenuProps = {
  workspace: Workspace;
  workspaces: Workspace[];
  onSelect: (workspaceId: string) => void;
  onCreate: () => void;
  onManageResources: () => void;
  onRename: (workspaceId: string) => void;
  onDelete: (workspaceId: string) => void;
};

export function WorkspaceMenu({
  workspace,
  workspaces,
  onSelect,
  onCreate,
  onManageResources,
  onRename,
  onDelete,
}: WorkspaceMenuProps) {
  const t = useTranslation();
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;

    function closeOutside(event: Event) {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    }

    document.addEventListener('pointerdown', closeOutside, true);
    document.addEventListener('focusin', closeOutside);
    return () => {
      document.removeEventListener('pointerdown', closeOutside, true);
      document.removeEventListener('focusin', closeOutside);
    };
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  return (
    <div
      ref={container}
      className="relative min-w-0"
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.stopPropagation();
          close();
        }
      }}
    >
      <h1>
        <Button
          ref={trigger}
          type="button"
          variant="ghost"
          className="h-10 max-w-full rounded-xl text-lg font-semibold tracking-tight has-[>svg]:px-2"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          title={workspace.name}
          data-testid={`workspace-item-menu-${workspace.id}`}
          onClick={() => {
            trigger.current?.focus();
            setOpen(!open);
          }}
        >
          <span className="truncate" data-testid="current-workspace-title">{workspace.name}</span>
          <ChevronDown className="text-muted-foreground" />
        </Button>
      </h1>
      {open && (
        <div
          id={menuId}
          className="absolute top-full left-0 mt-1 grid w-72 gap-1 rounded-2xl border bg-popover p-2 text-popover-foreground shadow-xl"
          onClick={close}
        >
          <div className="grid max-h-[40vh] overflow-y-auto overscroll-contain">
            {workspaces.map((item) => (
              <Button
                key={item.id}
                type="button"
                variant="ghost"
                className="min-w-0 justify-start"
                aria-current={item.id === workspace.id}
                onClick={() => onSelect(item.id)}
              >
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: item.color ?? DEFAULT_WORKSPACE_COLOR }}
                />
                <span className="truncate">{item.name}</span>
                {item.id === workspace.id && <Check className="ml-auto text-primary" />}
              </Button>
            ))}
          </div>
          <div className="grid border-t pt-1">
            <Button
              type="button"
              variant="ghost"
              className="justify-start"
              data-testid="manage-resources-button"
              onClick={onManageResources}
            >
              <Paperclip /> {t('管理关联资源')}
            </Button>
            <Button type="button" variant="ghost" className="justify-start" onClick={onCreate}>
              <Plus /> {t('新建工作区')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="justify-start"
              data-testid={`workspace-rename-${workspace.id}`}
              onClick={() => onRename(workspace.id)}
            >
              <Pencil /> {t('重命名')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="justify-start text-destructive hover:text-destructive"
              data-testid={`workspace-delete-${workspace.id}`}
              onClick={() => onDelete(workspace.id)}
            >
              <Trash2 /> {t('删除工作区')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
