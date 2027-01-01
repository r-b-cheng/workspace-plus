import {
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  Background,
  ConnectionMode,
  ViewportPortal,
  useViewport,
  getNodesBounds,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node as FlowNode,
  type NodeChange,
} from '@xyflow/react';
import { Maximize, Minus, Paperclip, Plus } from 'lucide-react';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';

import { useTranslation, translate } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { DrawingLayer, type DrawingLayerHandle } from '@/features/canvas/components/drawing-layer';
import { ImageCardNode } from '@/features/canvas/components/image-card-node';
import { MarkdownCardNode } from '@/features/canvas/components/markdown-card-node';
import { installCanvasE2eHooks } from '@/features/canvas/e2e-hooks';
import { filesFromClipboardApi, filesFromClipboardData, isTypingTarget } from '@/features/canvas/clipboard-images';
import { drawingClipboard, hasDrawingFocus } from '@/features/canvas/drawing-clipboard';
import {
  canvasEdgeArrowMarker,
  DEFAULT_CANVAS_EDGE_TYPE,
  fromPersistedCanvasEdge,
  fromPersistedCanvasNode,
  isValidCanvasConnection,
  type CanvasFlowData,
} from '@/features/canvas/persist';
import { boundingBox, unionBoundingBoxes } from '@/features/canvas/scene-transform';
import { MAX_ZOOM, MIN_ZOOM, useWorkspaceViewport } from '@/features/canvas/workspace-viewport';
import { beginImageImport, canMutateCanvas, useCanvasStore } from '@/features/canvas/store/canvas-store';
import type { CanvasNode, WorkspaceApp } from '@/lib/types';
import { appsForCanvas, resourceAppId, resourceBinding } from '../resource-layout';
import { ResourceCardNode, ResourceContext, type ResourceActions } from './resource-card-node';
import { StudioCardNode } from './studio-card-node';
import { StudioToolbar } from './studio-toolbar';
import '../studio.css';

const nodeTypes = {
  markdown: MarkdownCardNode,
  image: ImageCardNode,
  studioCard: StudioCardNode,
  resource: ResourceCardNode,
};

type WhiteboardPanelProps = ResourceActions & {
  workspaceId: string | null;
  workspaceName?: string;
  workspaceApps?: WorkspaceApp[];
  previewActive?: boolean;
  resourcesReady?: boolean;
};

const noApps: WorkspaceApp[] = [];

export function WhiteboardPanel(props: WhiteboardPanelProps) {
  return <TaskPanel key={props.workspaceId} {...props} />;
}

function TaskPanel({ workspaceId, workspaceName, workspaceApps = noApps, previewActive = false, resourcesReady = true, ...actions }: WhiteboardPanelProps) {
  const t = useTranslation();
  const apps = useMemo(() => appsForCanvas(workspaceId, workspaceApps), [workspaceId, workspaceApps]);
  const appIds = useMemo(() => [...apps.keys()], [apps]);
  const [hand, setHand] = useState(false);
  const [notice, setNotice] = useState('');
  const canUndo = useCanvasStore((state) => state.nodes.some((node) => {
    const binding = resourceBinding(node);
    return binding?.beforeTidy && apps.has(binding.workspaceAppId);
  }));
  const canvasError = useCanvasStore((state) => state.canvasError);
  const canvasLoading = useCanvasStore((state) => state.canvasLoading);
  const loadCanvas = useCanvasStore((state) => state.loadCanvas);
  const storeWorkspaceId = useCanvasStore((state) => state.workspaceId);
  const editable = useCanvasStore(canMutateCanvas);
  const drawingTool = useCanvasStore((state) => state.drawingTool);
  const canvasReady = workspaceId !== null && workspaceId === storeWorkspaceId && editable;
  const canvasRef = useRef<WorkspaceCanvasHandle>(null);

  useEffect(() => installCanvasE2eHooks(), []);
  useEffect(() => {
    if (previewActive) useCanvasStore.getState().setSelectedElementIds([]);
  }, [previewActive]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 2000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function createCard(kind: 'sticky' | 'todo' | 'markdown') {
    setHand(false);
    canvasRef.current?.createCard(kind);
  }

  function layout(undo: boolean) {
    if (!appIds.length) {
      setNotice(t('当前任务还没有关联资源'));
      return;
    }
    const moved = canvasRef.current?.layout(undo);
    if (undo) setNotice(t('已恢复整理前的位置'));
    else setNotice(moved ? t('已整理 {value} 张资源卡片', appIds.length) : t('资源卡片已整齐排列'));
  }

  return (
    <aside
      className="studio-panel relative flex h-full min-h-0 w-full min-w-0 flex-col"
      data-testid="whiteboard-panel"
      data-canvas-drawing-tool={drawingTool}
    >
      <StudioToolbar
        disabled={!canvasReady || previewActive}
        hand={hand}
        onHand={setHand}
        count={apps.size}
        canUndo={canUndo}
        onCreate={createCard}
        onLayout={layout}
        onReset={() => canvasRef.current?.reset()}
        onFit={() => canvasRef.current?.fitContent()}
        onImages={(files) => canvasRef.current?.addImageFiles(files)}
      />
      {notice && <div role="status" className="studio-toast">{notice}</div>}

      {canvasReady && canvasError ? (
        <p role="alert" className="absolute inset-x-6 top-20 z-10 rounded-lg bg-card px-3 py-2 text-sm text-destructive shadow-md">
          {canvasError.message}
        </p>
      ) : null}

      {canvasReady ? (
        <ReactFlowProvider key={workspaceId}>
          <ResourceContext.Provider value={{ apps, ...actions }}>
            <WorkspaceCanvas
              ref={canvasRef}
              workspaceId={workspaceId}
              appIds={appIds}
              hand={hand}
              previewActive={previewActive}
              resourcesReady={resourcesReady}
              onAddApp={actions.onAddApp}
              onNote={() => createCard('sticky')}
            />
          </ResourceContext.Provider>
        </ReactFlowProvider>
      ) : workspaceId ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
          {canvasLoading || !storeWorkspaceId ? (
            <p role="status">{t('正在加载白板…')}</p>
          ) : (
            <>
              <p role="alert">
                {workspaceId === storeWorkspaceId ? t('白板加载失败。') : t('当前工作区的白板尚未加载。')}
                {canvasError?.message}
              </p>
              <Button
                type="button"
                variant="outline"
                data-testid="retry-load-canvas-button"
                onClick={() => void loadCanvas(workspaceId)}
              >
                {t('重新加载白板')}
              </Button>
            </>
          )}
        </div>
      ) : (
        <div className="flex flex-1 flex-col justify-center gap-2 p-6 text-sm text-muted-foreground">
          <p className="m-0 font-medium text-foreground">{t('还没有工作区')}</p>
          <p className="m-0">
            {workspaceName
              ? t('「{value}」的白板会显示在这里。', workspaceName)
              : t('创建工作区后，这里会作为当前工作区的记录空间。不会在中间区域嵌入外部软件。')}
          </p>
        </div>
      )}
    </aside>
  );
}

type WorkspaceCanvasHandle = {
  layout: (undo: boolean) => boolean;
  reset: () => void;
  createCard: (kind: 'sticky' | 'todo' | 'markdown') => void;
  fitContent: () => void;
  addImageFiles: (files: File[]) => void;
};

type WorkspaceCanvasProps = {
  workspaceId: string;
  appIds: string[];
  hand: boolean;
  previewActive: boolean;
  resourcesReady: boolean;
  onAddApp?: () => void;
  onNote: () => void;
};

const WorkspaceCanvas = forwardRef<WorkspaceCanvasHandle, WorkspaceCanvasProps>(
  function WorkspaceCanvas({ workspaceId, appIds, hand, previewActive, resourcesReady, onAddApp, onNote }, ref) {
  const t = useTranslation();
  const storeWorkspaceId = useCanvasStore((state) => state.workspaceId);
  const productNodes = useCanvasStore((state) => state.nodes);
  const productEdges = useCanvasStore((state) => state.edges);
  const assetUrls = useCanvasStore((state) => state.assetUrls);
  const missingAssets = useCanvasStore((state) => state.missingAssets);
  const canvasLoading = useCanvasStore((state) => state.canvasLoading);
  const layoutResources = useCanvasStore((state) => state.layoutResources);
  const applyFlowEdges = useCanvasStore((state) => state.applyFlowEdges);
  const addImageFromFile = useCanvasStore((state) => state.addImageFromFile);
  const scene = useCanvasStore((state) => state.scene);
  const drawingTool = useCanvasStore((state) => state.drawingTool);
  const selectedElementIds = useCanvasStore((state) => state.selectedElementIds);
  const setSelectedElementIds = useCanvasStore((state) => state.setSelectedElementIds);
  const { screenToFlowPosition, getNodes, fitBounds, setViewport } = useReactFlow();
  const paneRef = useRef<HTMLDivElement>(null);
  const drawingLayerRef = useRef<DrawingLayerHandle>(null);
  const viewportProps = useWorkspaceViewport(workspaceId);
  const drawing = drawingTool !== 'select';
  const blockCardDelete = hand || drawing || selectedElementIds.length > 0;

  const previewActiveRef = useRef(previewActive);
  previewActiveRef.current = previewActive;
  const paneWidth = () => paneRef.current?.clientWidth || 1024;
  const appIdsKey = appIds.join('\0');
  useLayoutEffect(() => {
    if (resourcesReady) layoutResources(workspaceId, appIds, paneWidth(), 'attach');
  // Only resource membership/order changes should reconcile card positions.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutResources, workspaceId, appIdsKey, resourcesReady]);

  // Store edits replace only the changed node. Preserve React Flow identity
  // for other cards so typing does not invalidate the whole board.
  const flowByNode = useMemo(() => new WeakMap<CanvasNode, FlowNode<CanvasFlowData>>(), []);
  const mappedNodes = useMemo(() => {
    const active = new Set(appIds);
    const result: FlowNode<CanvasFlowData>[] = [];
    for (const node of productNodes) {
      if (node.workspaceId !== workspaceId) continue;
      const appId = resourceAppId(node);
      if (appId && !active.delete(appId)) continue;
      const cached = flowByNode.get(node);
      if (cached) {
        result.push(cached);
        continue;
      }
      const flow = fromPersistedCanvasNode(node);
      if (appId) {
        flow.type = 'resource';
        flow.deletable = false;
        flow.connectable = false;
        flow.data.workspaceAppId = appId;
      } else if (node.assetId) {
        flow.data.imageUrl = assetUrls[node.assetId];
        flow.data.imageMissing = Boolean(missingAssets[node.assetId]);
      }
      if (!node.assetId) flowByNode.set(node, flow);
      result.push(flow);
    }
    return result;
  }, [appIds, assetUrls, flowByNode, missingAssets, productNodes, workspaceId]);
  const mappedEdges = useMemo(
    () => (storeWorkspaceId === workspaceId ? productEdges.map(fromPersistedCanvasEdge) : []),
    [productEdges, storeWorkspaceId, workspaceId],
  );

  const [nodes, setNodes] = useState<FlowNode<CanvasFlowData>[]>(mappedNodes);
  const [edges, setEdges] = useState<Edge[]>(mappedEdges);

  const latestNodes = useRef(nodes);
  useLayoutEffect(() => {
    const previous = new Map(latestNodes.current.map((node) => [node.id, node]));
    latestNodes.current = mappedNodes.map((node) => {
      const old = previous.get(node.id);
      if (old?.dragging || old?.resizing) return { ...old, data: node.data };
      return old?.selected ? { ...node, selected: true } : node;
    });
    setNodes(latestNodes.current);
  }, [mappedNodes]);

  useEffect(() => {
    setEdges(mappedEdges);
  }, [mappedEdges]);

  const onNodesChange = useCallback(
    (changes: NodeChange<FlowNode<CanvasFlowData>>[]) => {
      const next = applyNodeChanges(changes, latestNodes.current);
      latestNodes.current = next;
      setNodes(next);
      const state = useCanvasStore.getState();
      if (state.workspaceId !== workspaceId) return;
      const changed = new Set<string>();
      const removed: string[] = [];
      for (const change of changes) {
        if (change.type === 'remove') removed.push(change.id);
        if (change.type === 'position' && change.dragging === false) changed.add(change.id);
        if (change.type === 'dimensions' && change.resizing === false) changed.add(change.id);
      }
      if (removed.length) state.deleteNodes(removed);
      if (changed.size) state.commitNodeGeometry(workspaceId, next.filter((node) => changed.has(node.id)));
    },
    [workspaceId],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      if (useCanvasStore.getState().workspaceId !== workspaceId) return;
      const next = applyEdgeChanges(changes, edges);
      setEdges(next);
      if (changes.some((change) => change.type === 'remove')) applyFlowEdges(next);
    },
    [applyFlowEdges, edges, workspaceId],
  );

  const isValidConnection = useCallback(
    (connection: Connection | Edge) => isValidCanvasConnection(connection, edges),
    [edges],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (useCanvasStore.getState().workspaceId !== workspaceId || !isValidCanvasConnection(connection, edges)) return;
      const next = addEdge(
        {
          ...connection,
          type: DEFAULT_CANVAS_EDGE_TYPE,
          markerEnd: canvasEdgeArrowMarker(),
        },
        edges,
      );
      setEdges(next);
      applyFlowEdges(next);
    },
    [applyFlowEdges, edges, workspaceId],
  );

  const addImages = useCallback(
    (files: File[], position?: { x: number; y: number }, source: 'clipboard' | 'drag_drop' | 'manual_import' = 'drag_drop') => {
      files.forEach((file, index) => {
        const nextPosition = position
          ? { x: position.x + index * 24, y: position.y + index * 24 }
          : undefined;
        void addImageFromFile(file, source, nextPosition);
      });
    },
    [addImageFromFile],
  );

  const addImageFiles = useCallback(
    (files: File[]) => {
      const rect = paneRef.current?.getBoundingClientRect();
      const position = rect
        ? screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
        : { x: 96, y: 96 };
      addImages(files, position, 'manual_import');
    },
    [addImages, screenToFlowPosition],
  );

  const fitContent = useCallback(() => {
    const nodeBoxes =
      getNodes().length > 0
        ? [getNodesBounds(getNodes())]
        : [];
    const drawingBoxes = useCanvasStore.getState().scene.elements.map(boundingBox);
    const bounds = unionBoundingBoxes([...nodeBoxes, ...drawingBoxes]);
    if (!bounds) {
      void setViewport({ x: 0, y: 0, zoom: 1 }, { duration: 180 });
      return;
    }
    void fitBounds(bounds, { padding: 0.18, duration: 180 });
  }, [fitBounds, getNodes, setViewport]);

  useImperativeHandle(ref, () => ({
    fitContent,
    addImageFiles,
    layout: (undo) => layoutResources(workspaceId, appIds, paneWidth(), undo ? 'undo' : 'tidy'),
    reset: () => void setViewport({ x: 0, y: 0, zoom: 1 }),
    createCard(kind) {
      const state = useCanvasStore.getState();
      const rect = paneRef.current?.getBoundingClientRect();
      if (!rect || state.workspaceId !== workspaceId) return;
      state.setDrawingTool('select');
      state.setSelectedElementIds([]);
      const center = screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
      const point = { x: center.x - 140, y: center.y - 90 };
      while (state.nodes.some((node) => Math.abs(node.x - point.x) < 16 && Math.abs(node.y - point.y) < 16)) {
        point.x += 24;
        point.y += 24;
      }
      state.createCard(kind, point);
    },
  }));

  const onDragOver = useCallback((event: DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }, []);

  const onDrop = useCallback(
    (event: DragEvent) => {
      event.preventDefault();
      if (useCanvasStore.getState().canvasLoading) {
        return;
      }
      const files = [...event.dataTransfer.files].filter((file) => file.type.startsWith('image/'));
      if (files.length === 0) {
        return;
      }
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      addImages(files, position);
    },
    [addImages, screenToFlowPosition],
  );

  const onSelectDrawingElements = useCallback(
    (ids: string[], focusCanvas = true) => {
      if (focusCanvas) paneRef.current?.focus({ preventScroll: true });
      setSelectedElementIds(ids);
      latestNodes.current = latestNodes.current.map((node) => node.selected ? { ...node, selected: false } : node);
      setNodes(latestNodes.current);
    },
    [setSelectedElementIds],
  );

  useEffect(() => {
    const isCurrentCanvas = () => {
      if (previewActiveRef.current) return false;
      const state = useCanvasStore.getState();
      return state.workspaceId === workspaceId && canMutateCanvas(state);
    };

    const placeClipboardImages = (files: File[]) => {
      if (files.length === 0) {
        return;
      }
      const rect = paneRef.current?.getBoundingClientRect();
      const position = rect
        ? screenToFlowPosition({
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
          })
        : { x: 96, y: 96 };
      addImages(files, position, 'clipboard');
    };

    const { enableCommand, onCopy, pasteDrawing, onDuplicate } = drawingClipboard(
      () => isCurrentCanvas() && !hand && hasDrawingFocus(paneRef.current),
      onSelectDrawingElements,
    );

    const onPaste = async (event: ClipboardEvent) => {
      if (event.defaultPrevented || !isCurrentCanvas() || document.querySelector('[role=dialog]')) {
        return;
      }
      if (isTypingTarget(event.target)) {
        return;
      }
      const files = filesFromClipboardData(event.clipboardData);
      if (files.length > 0) {
        event.preventDefault();
        placeClipboardImages(files);
        return;
      }
      if (pasteDrawing(event)) return;
      const finishRead = beginImageImport();
      let success = false;
      try {
        const fallback = await filesFromClipboardApi();
        if (isCurrentCanvas()) placeClipboardImages(fallback);
        success = true;
      } catch {
        if (isCurrentCanvas()) {
          useCanvasStore.setState({ canvasError: { code: 'Validation', message: translate('无法读取剪贴板图片，请重新粘贴。') } });
        }
      } finally {
        finishRead(success);
      }
    };

    window.addEventListener('beforecopy', enableCommand);
    window.addEventListener('beforepaste', enableCommand);
    window.addEventListener('copy', onCopy);
    window.addEventListener('paste', onPaste);
    window.addEventListener('keydown', onDuplicate);
    return () => {
      window.removeEventListener('beforecopy', enableCommand);
      window.removeEventListener('beforepaste', enableCommand);
      window.removeEventListener('copy', onCopy);
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('keydown', onDuplicate);
    };
  }, [addImages, screenToFlowPosition, workspaceId, previewActive, hand, onSelectDrawingElements]);

  const onPaneClick = useCallback(() => {
    paneRef.current?.focus({ preventScroll: true });
    if (useCanvasStore.getState().selectedElementIds.length > 0) {
      setSelectedElementIds([]);
    }
  }, [setSelectedElementIds]);

  const onPaneDoubleClick = useCallback(
    (event: ReactMouseEvent) => {
      if (hand || useCanvasStore.getState().drawingTool !== 'select') {
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      if (target.closest('.react-flow__node') || target.closest('.react-flow__edge')) {
        return;
      }
      if (!target.closest('.react-flow__pane')) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const point = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      drawingLayerRef.current?.openTextDraft(point.x, point.y);
    },
    [hand, screenToFlowPosition],
  );

  const resources = mappedNodes.filter((node) => node.type === 'resource');
  const heading = resources.length ? {
    left: Math.min(...resources.map((node) => node.position.x)),
    top: Math.min(...resources.map((node) => node.position.y)) - 38,
  } : null;

  return (
    <div
      ref={paneRef}
      tabIndex={0}
      data-hand={hand}
      className="workspace-canvas relative min-h-0 flex-1"
      data-testid="workspace-canvas"
      data-canvas-drawing-tool={drawingTool}
    >
      <ReactFlow
        {...viewportProps}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        isValidConnection={isValidConnection}
        onPaneClick={onPaneClick}
        onDoubleClick={onPaneDoubleClick}
        onSelectionChange={({ nodes: selectedNodes }) => {
          if (selectedNodes.length > 0 && useCanvasStore.getState().selectedElementIds.length > 0) {
            setSelectedElementIds([]);
          }
        }}
        onDragOver={onDragOver}
        onDrop={onDrop}
        nodesDraggable={!canvasLoading && !drawing && !hand}
        nodesConnectable={!canvasLoading && !drawing && !hand}
        elementsSelectable={!drawing && !hand}
        panOnDrag={drawing ? [1, 2] : true}
        edgesReconnectable={false}
        connectionMode={ConnectionMode.Loose}
        defaultEdgeOptions={{
          type: DEFAULT_CANVAS_EDGE_TYPE,
          markerEnd: canvasEdgeArrowMarker(),
        }}
        deleteKeyCode={blockCardDelete || previewActive ? null : ['Backspace', 'Delete']}
        zoomOnDoubleClick={false}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        fitView={false}
        proOptions={{ hideAttribution: false }}
      >
        <Background gap={23} size={1.15} color="var(--studio-dots)" />
        {heading && (
          <ViewportPortal>
            <div className="studio-heading" style={heading}>
              <Paperclip size={17} /> {t('关联资源')} <span>{resources.length}</span>
            </div>
          </ViewportPortal>
        )}
        <DrawingLayer ref={drawingLayerRef} onSelectElements={onSelectDrawingElements} />
        <ZoomControls onFit={fitContent} />
      </ReactFlow>
      {!canvasLoading && nodes.length === 0 && scene.elements.length === 0 ? (
        <div className="studio-empty">
          <button type="button" onClick={onNote}><Plus size={17} />{t('添加第一张便签')}</button>
          {onAddApp && <button type="button" onClick={onAddApp}><Paperclip size={16} />{t('关联资源')}</button>}
        </div>
      ) : null}
    </div>
  );
});

function ZoomControls({ onFit }: { onFit: () => void }) {
  const t = useTranslation();
  const { zoomIn, zoomOut } = useReactFlow();
  const { zoom } = useViewport();
  return (
    <div className="studio-zoom studio-glass nopan nodrag" role="group" aria-label={t('画布视图')}>
      <button type="button" aria-label={t('缩小')} disabled={zoom <= MIN_ZOOM} onClick={() => void zoomOut()}><Minus /></button>
      <span>{Math.round(zoom * 100)}%</span>
      <button type="button" aria-label={t('放大')} disabled={zoom >= MAX_ZOOM} onClick={() => void zoomIn()}><Plus /></button>
      <i />
      <button type="button" aria-label={t('适合窗口')} onClick={onFit}><Maximize /></button>
    </div>
  );
}
