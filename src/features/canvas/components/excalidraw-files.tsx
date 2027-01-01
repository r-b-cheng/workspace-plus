import { FileDown, FileUp, FolderOpen } from 'lucide-react';
import { useRef, useState, type KeyboardEventHandler } from 'react';

import { useLanguage, useTranslation } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { saveExcalidrawFile } from '@/features/api/excalidraw-api';
import { prepareExport } from '../excalidraw/export';
import { prepareImport } from '../excalidraw/import';
import { MAX_FILE_BYTES, type Drawing } from '../excalidraw/shared';
import { canMutateCanvas, useCanvasStore } from '../store/canvas-store';

type Preview =
  | { action: '导入'; elements: Drawing[]; count: number; issues: string[] }
  | { action: '导出'; json: string; count: number; issues: string[] }
  | { action: '文件'; error: string; count: 0; issues: string[] };

type Props = {
  workspaceId: string | null;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onMenuKey: KeyboardEventHandler<HTMLDivElement>;
  onImported: () => void;
};

// Keyed by the active, editable workspace so a pending read cannot target another task.
export function ExcalidrawFiles({ workspaceId, open, onToggle, onClose, onMenuKey, onImported }: Props) {
  const t = useTranslation();
  const language = useLanguage();
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);

  function fail(error: unknown) {
    const message = error instanceof Error ? error.message : t('文件操作失败，请重试。');
    setPreview({ action: '文件', count: 0, issues: [], error: message });
  }

  function read(file: File) {
    if (file.size > MAX_FILE_BYTES) {
      fail(new Error(t('请选择 12 MB 以内的文件。')));
      return;
    }
    setBusy(true);
    const reader = new FileReader();
    reader.onerror = () => fail(new Error(t('读取文件失败，请检查权限。')));
    reader.onloadend = () => setBusy(false);
    reader.onload = () => {
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(reader.result as ArrayBuffer);
        const result = prepareImport(text);
        setPreview({ action: '导入', ...result, count: result.elements.length });
      } catch (error) {
        fail(error instanceof TypeError ? new Error(t('文件需要使用 UTF-8 编码。')) : error);
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function exportDrawing() {
    const state = useCanvasStore.getState();
    if (!canMutateCanvas(state) || state.workspaceId !== workspaceId) return;
    try {
      const result = prepareExport(state.scene.elements, state.nodes, state.edges.length);
      setPreview({ action: '导出', ...result });
    } catch (error) {
      fail(error);
    }
  }

  async function confirm() {
    const state = useCanvasStore.getState();
    if (!preview || preview.action === '文件' || !preview.count || busy ||
        !canMutateCanvas(state) || state.workspaceId !== workspaceId) return;
    setPreview(null);
    if (preview.action === '导入') {
      const ids = new Set(state.scene.elements.map(element => element.id));
      for (const element of preview.elements) {
        if (ids.has(element.id)) {
          fail(new Error(t('新增对象 ID 冲突，请重新导入。')));
          return;
        }
        ids.add(element.id);
      }
      state.upsertSceneElements(preview.elements);
      state.setDrawingTool('select');
      state.setSelectedElementIds(preview.elements.map(element => element.id));
      onImported();
      return;
    }
    setBusy(true);
    try {
      await saveExcalidrawFile(preview.json);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        disabled={!workspaceId || busy}
        aria-label={t('文件')}
        title={t('Excalidraw 文件')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={onToggle}
      >
        <FolderOpen />
      </button>
      <input
        hidden
        ref={input}
        aria-label={t('选择 Excalidraw 文件')}
        type="file"
        accept=".excalidraw"
        onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) read(file);
        }}
      />
      {open && (
        <div className="studio-menu studio-glass" role="menu" aria-label={t('文件')} onKeyDown={onMenuKey} onClick={onClose}>
          <span>{t('Excalidraw · 绘图层')}</span>
          <button type="button" role="menuitem" onClick={() => input.current?.click()}>
            <FileUp />{t('导入 .excalidraw')}
          </button>
          <button type="button" role="menuitem" onClick={exportDrawing}>
            <FileDown />{t('导出 .excalidraw')}
          </button>
        </div>
      )}
      {preview && (
        <Dialog open onOpenChange={next => { if (!next) setPreview(null); }}>
          <DialogContent onCloseAutoFocus={event => {
            event.preventDefault();
            button.current?.focus();
          }}>
            <DialogTitle>Excalidraw {t(preview.action)}</DialogTitle>
            <DialogDescription>
              {preview.action === '文件' ? preview.error :
                !preview.count ? t('没有可{value}的绘图对象。', t(preview.action)) :
                preview.action === '导入' ? t('向当前任务新增 {value} 个绘图对象，保留已有内容。', preview.count) :
                t('将当前绘图层的 {value} 个对象保存到本地文件。', preview.count)}
            </DialogDescription>
            {preview.issues.length > 0 && (
              <ul className="max-h-[45vh] list-disc space-y-1 overflow-auto pl-5 text-sm">
                {preview.issues.map(issue => <li key={issue}>{issue}</li>)}
              </ul>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPreview(null)}>
                {preview.count ? t('取消') : t('知道了')}
              </Button>
              {preview.count > 0 && (
                <Button type="button" onClick={confirm}>
                  {language === 'zh-CN'
                    ? (preview.issues.length ? '接受限制并' : '确认') + preview.action
                    : preview.issues.length ? t('接受限制并') : t(preview.action)}
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
