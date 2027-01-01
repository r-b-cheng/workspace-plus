import { AppWindow, FolderPlus, RefreshCw, X } from 'lucide-react';

import { useTranslation } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { AppScanFolder } from '@/features/api/app-api';
import { AppSearchResults } from '@/features/apps/components/app-search-results';
import { isMacOS } from '@/lib/platform';
import type { InstalledApp } from '@/lib/types';

type AddAppDialogProps = {
  open: boolean;
  query: string;
  apps: InstalledApp[];
  scanFolders?: AppScanFolder[];
  onAddScanFolders?: () => void;
  onRemoveScanFolder?: (path: string) => void;
  loading?: boolean;
  refreshing?: boolean;
  launchingAppIds?: string[];
  errorMessage?: string | null;
  onOpenChange: (open: boolean) => void;
  onQueryChange: (query: string) => void;
  onSelect: (app: InstalledApp) => void;
  onRefresh: () => void;
  onAddManual: () => void;
};

export function AddAppDialog({
  open,
  query,
  apps,
  scanFolders = [],
  onAddScanFolders,
  onRemoveScanFolder,
  loading = false,
  refreshing = false,
  launchingAppIds = [],
  errorMessage,
  onOpenChange,
  onQueryChange,
  onSelect,
  onRefresh,
  onAddManual,
}: AddAppDialogProps) {
  const t = useTranslation();
  const macOS = isMacOS();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="add-app-dialog"
        className="top-20 left-1/2 flex max-h-[calc(100vh-6rem)] w-[360px] max-w-[calc(100vw-2rem)] translate-x-[-50%] translate-y-0 flex-col gap-0 overflow-y-auto rounded-[10px] border-[#e0e6f0] p-5"
      >
        <DialogHeader className="mb-3.5 text-left">
          <DialogTitle>{t('添加软件到工作区')}</DialogTitle>
          <DialogDescription>{t('点击软件即可启动并加入当前工作区')}</DialogDescription>
        </DialogHeader>
        <Input
          data-testid="add-app-search-input"
          placeholder={t('搜索软件名称')}
          className="mb-3.5 h-11 shrink-0 rounded-lg"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
        />
        <div className="min-h-16 max-h-72 overflow-y-auto">
          {loading ? (
            <p className="py-6 text-sm text-muted-foreground">{t('正在加载软件列表…')}</p>
          ) : (
            <AppSearchResults
              apps={apps}
              query={query}
              launchingAppIds={launchingAppIds}
              onSelect={onSelect}
            />
          )}
        </div>
        {errorMessage ? <p className="mt-3 text-sm text-destructive">{errorMessage}</p> : null}
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-auto rounded-lg px-3 py-2"
            data-testid="refresh-installed-apps-button"
            disabled={refreshing || (macOS && loading)}
            onClick={onRefresh}
          >
            <RefreshCw size={16} />
            {refreshing ? t('刷新中…') : t('刷新软件列表')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="h-auto rounded-lg px-3 py-2"
            data-testid="add-manual-app-button"
            disabled={macOS && (loading || refreshing)}
            onClick={onAddManual}
          >
            <AppWindow size={16} />
            {macOS ? t('手动添加 .app') : t('手动添加 exe / lnk')}
          </Button>
          {macOS && onAddScanFolders ? (
            <Button
              type="button"
              variant="outline"
              className="h-auto rounded-lg px-3 py-2"
              disabled={loading || refreshing}
              onClick={onAddScanFolders}
            >
              <FolderPlus size={16} />
              {t('添加扫描目录')}
            </Button>
          ) : null}
        </div>
        {macOS && scanFolders.length > 0 ? (
          <ul className="mt-3 max-h-32 shrink-0 divide-y overflow-y-auto border-t text-xs">
            {scanFolders.map(({ path, status }) => (
              <li key={path} className="flex items-center gap-2 py-1">
                <div className="min-w-0 flex-1 break-all">
                  {path}
                  {status !== 'complete' ? (
                    <p className="mt-1 break-normal text-amber-800" role="status">
                      {status === 'unavailable'
                        ? t('无法访问，请检查磁盘连接和权限。')
                        : t('仅扫描了部分内容，请检查权限或选择更小的目录。')}
                    </p>
                  ) : null}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  className="size-8 shrink-0"
                  title={t('停止扫描 {value}', path)}
                  aria-label={t('停止扫描 {value}', path)}
                  disabled={loading || refreshing}
                  onClick={() => onRemoveScanFolder?.(path)}
                >
                  <X size={14} />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
