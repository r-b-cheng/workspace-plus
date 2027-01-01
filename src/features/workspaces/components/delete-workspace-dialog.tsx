import { useTranslation } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export const DELETE_WORKSPACE_CONFIRM_COPY =
  '删除工作区只会删除本产品内的工作区数据，不卸载软件，也不关闭真实窗口。';

type DeleteWorkspaceDialogProps = {
  open: boolean;
  workspaceName?: string;
  submitting?: boolean;
  errorMessage?: string | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void> | void;
};

export function DeleteWorkspaceDialog({
  open,
  workspaceName,
  submitting = false,
  errorMessage,
  onOpenChange,
  onConfirm,
}: DeleteWorkspaceDialogProps) {
  const t = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="delete-workspace-dialog" className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('删除工作区')}</DialogTitle>
          <DialogDescription data-testid="delete-workspace-confirm-copy">
            {workspaceName ? t('确定删除「{value}」吗？', workspaceName) : t('确定删除这个工作区吗？')}
            {t(DELETE_WORKSPACE_CONFIRM_COPY)}
          </DialogDescription>
        </DialogHeader>
        {errorMessage ? <p className="text-sm text-destructive">{errorMessage}</p> : null}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            data-testid="delete-workspace-cancel"
            onClick={() => onOpenChange(false)}
          >
            {t('取消')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            data-testid="delete-workspace-confirm"
            disabled={submitting}
            onClick={() => void onConfirm()}
          >
            {submitting ? t('删除中…') : t('删除工作区')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
