import { Plus } from 'lucide-react';

import { useTranslation } from '@/lib/i18n';
import { Button } from '@/components/ui/button';

type EmptyWorkspacesStateProps = {
  onCreate: () => void;
};

export function EmptyWorkspacesState({ onCreate }: EmptyWorkspacesStateProps) {
  const t = useTranslation();
  return (
    <section
      className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-8 text-center"
      data-testid="empty-workspaces-state"
    >
      <h1 className="text-2xl font-semibold">{t('创建第一个工作区')}</h1>
      <p className="m-0 max-w-xl text-muted-foreground">
        {t('在同一张画布上记录想法、放置图片，关联常用应用和窗口。')}
      </p>
      <Button
        className="h-10 rounded-full px-4"
        data-testid="empty-workspaces-create-button"
        onClick={onCreate}
      >
        <Plus size={18} />
        {t('新建工作区')}
      </Button>
    </section>
  );
}
