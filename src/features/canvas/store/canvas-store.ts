import { create } from 'zustand';
import type { Edge, Node } from '@xyflow/react';

import { canvasApi } from '@/features/api/canvas-api';
import { AppApiError } from '@/features/api/tauri-client';
import {
  cryptoRandomId,
  DEFAULT_IMAGE_HEIGHT,
  DEFAULT_IMAGE_WIDTH,
  DEFAULT_MARKDOWN_FONT_SIZE,
  DEFAULT_MARKDOWN_HEIGHT,
  DEFAULT_MARKDOWN_WIDTH,
  isMarkdownFontSize,
  mergeMarkdownFontSize,
  productNodeFromInput,
  toCanvasEdgeInput,
  toCanvasNodeInput,
  toPersistedCanvasEdge,
  toPersistedCanvasNode,
  type MarkdownFontSize,
} from '@/features/canvas/persist';
import { resolveArrowBindings } from '@/features/canvas/arrow-bindings';
import {
  emptyCanvasScene,
  normalizeCanvasScene,
  normalizeCanvasSceneElement,
  sceneHasContent,
} from '@/features/canvas/scene';
import { assertImageSize, blobToBase64, isImageFile } from '@/features/canvas/file';
import { arrangeResources, clearDetachedTidyUndo, missingResources, resourceAppId, resourceGrid, restoreDetachedResources } from '../resource-layout';
import type { Point } from '../scene-transform';
import { userMessageForError } from '@/lib/errors';
import type {
  CanvasDrawingTool,
  CanvasEdge,
  CanvasNode,
  CanvasSaveStatus,
  CanvasScene,
  CanvasSceneElement,
  CommandError,
} from '@/lib/types';

export const SAVE_DEBOUNCE_MS = 600;

export type CanvasStoreData = {
  workspaceId: string | null;
  hydratedWorkspaceId: string | null;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  scene: CanvasScene;
  drawingTool: CanvasDrawingTool;
  selectedElementIds: string[];
  assetUrls: Record<string, string>;
  missingAssets: Record<string, true>;
  saveStatus: CanvasSaveStatus;
  lastSavedAt: string | null;
  canvasLoading: boolean;
  canvasError: CommandError | null;
  dirty: boolean;
};

export type CanvasStore = CanvasStoreData & {
  loadCanvas: (workspaceId: string) => Promise<void>;
  clearCanvas: () => void;
  createMarkdownCard: (position?: { x: number; y: number }) => CanvasNode | null;
  createCard: (kind: 'sticky' | 'todo' | 'markdown', position?: Point) => CanvasNode | null;
  layoutResources: (workspaceId: string, appIds: string[], width: number, action: 'attach' | 'tidy' | 'undo') => boolean;
  commitNodeGeometry: (workspaceId: string, changes: Node[]) => void;
  updateNodeFields: (
    nodeId: string,
    patch: Partial<Pick<CanvasNode, 'title' | 'contentMarkdown' | 'color' | 'metadataJson'>>,
  ) => void;
  setMarkdownFontSize: (nodeId: string, size: MarkdownFontSize | number) => void;
  deleteNodes: (nodeIds: string[]) => void;
  applyFlowSnapshot: (flowNodes: Node[], flowEdges?: Edge[]) => void;
  applyFlowEdges: (flowEdges: Edge[]) => void;
  setDrawingTool: (tool: CanvasDrawingTool) => void;
  upsertSceneElements: (elements: CanvasSceneElement[]) => void;
  removeSceneElements: (elementIds: string[]) => void;
  setSelectedElementIds: (elementIds: string[]) => void;
  addImageFromFile: (
    file: File,
    source: 'clipboard' | 'drag_drop' | 'manual_import',
    position?: { x: number; y: number },
  ) => Promise<CanvasNode | null>;
  scheduleSave: () => void;
  flushSave: () => Promise<void>;
  retrySave: () => Promise<void>;
  reset: () => void;
};

export const initialCanvasStoreData: CanvasStoreData = {
  workspaceId: null,
  hydratedWorkspaceId: null,
  nodes: [],
  edges: [],
  scene: emptyCanvasScene(),
  drawingTool: 'select',
  selectedElementIds: [],
  assetUrls: {},
  missingAssets: {},
  saveStatus: 'idle',
  lastSavedAt: null,
  canvasLoading: false,
  canvasError: null,
  dirty: false,
};

function canvasHasContent(nodes: CanvasNode[], edges: CanvasEdge[], scene: CanvasScene): boolean {
  return nodes.length > 0 || edges.length > 0 || sceneHasContent(scene);
}

let canvasRequestSeq = 0;
let dirtyRevision = 0;
let pendingSave: { revision: number; done: Promise<void> } | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let hydrateSeq = 0;
let pendingImageImports = 0;
let imageImportGeneration = 0;
let imageImportWaiters: Array<(success: boolean) => void> = [];

function nextImageImportResult() {
  return new Promise<boolean>((resolve) => imageImportWaiters.push(resolve));
}

// Track the clipboard read as well as each asset write it starts.
export function beginImageImport() {
  const generation = imageImportGeneration;
  pendingImageImports += 1;
  return (success: boolean) => {
    if (generation !== imageImportGeneration) return;
    pendingImageImports -= 1;
    if (!success || pendingImageImports === 0) {
      for (const resolve of imageImportWaiters) resolve(success);
      imageImportWaiters = [];
    }
  };
}

function toCommandError(error: unknown): CommandError {
  if (error instanceof AppApiError) {
    return { code: error.code, message: userMessageForError(error) };
  }
  if (error instanceof Error && error.message) {
    return { code: 'Internal', message: error.message };
  }
  return { code: 'Internal', message: '操作失败，请重试。' };
}

function clearSaveTimer() {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
}

function nextZIndex(nodes: CanvasNode[]): number {
  return nodes.reduce((max, node) => Math.max(max, node.zIndex), 0) + 1;
}

function markDirty(set: (partial: Partial<CanvasStoreData>) => void) {
  dirtyRevision += 1;
  set({ dirty: true });
}

// A native close can arrive before the save debounce, or during an asset write.
// Recheck after each await since another edit may have arrived in the meantime.
export async function flushCanvasBeforeClose(): Promise<boolean> {
  const state = useCanvasStore.getState;
  while (pendingImageImports > 0 || state().dirty) {
    if (pendingImageImports > 0) {
      if (!await nextImageImportResult()) return false;
      continue;
    }
    if (!hasHydratedCanvas(state())) return false;
    await state().flushSave();
    if (state().saveStatus === 'save-failed') return false;
  }
  return true;
}

// The outgoing canvas can still be flushed while a workspace switch blocks edits.
function hasHydratedCanvas(state: CanvasStoreData): state is CanvasStoreData & { workspaceId: string } {
  return Boolean(state.workspaceId) && state.workspaceId === state.hydratedWorkspaceId;
}

export function canMutateCanvas(state: CanvasStoreData): state is CanvasStoreData & { workspaceId: string } {
  return hasHydratedCanvas(state) && !state.canvasLoading;
}

function mergeDraft<T extends { id: string }>(persisted: T[], draft: T[]): T[] {
  const items = new Map(persisted.map((item) => [item.id, item]));
  for (const item of draft) {
    items.set(item.id, item);
  }
  return [...items.values()];
}

export const useCanvasStore = create<CanvasStore>((set, get) => ({
  ...initialCanvasStoreData,

  async loadCanvas(workspaceId) {
    const previous = get();
    const sameWorkspace = previous.workspaceId === workspaceId;
    if (sameWorkspace && (previous.canvasLoading || (previous.dirty && hasHydratedCanvas(previous)))) {
      return;
    }

    if (!sameWorkspace && (previous.dirty || pendingImageImports > 0)) {
      if (!hasHydratedCanvas(previous)) {
        return;
      }
      const outgoingSeq = canvasRequestSeq;
      set({ canvasLoading: true, canvasError: null });
      while (pendingImageImports > 0) {
        await nextImageImportResult();
        if (outgoingSeq !== canvasRequestSeq || get().workspaceId !== previous.workspaceId) {
          return;
        }
      }
      while (get().dirty) {
        await get().flushSave();
        const afterFlush = get();
        if (outgoingSeq !== canvasRequestSeq || afterFlush.workspaceId !== previous.workspaceId) {
          return;
        }
        if (afterFlush.saveStatus === 'save-failed') {
          set({ canvasLoading: false });
          return;
        }
      }
    }

    const seq = ++canvasRequestSeq;
    hydrateSeq += 1;
    clearSaveTimer();
    if (sameWorkspace && previous.dirty) {
      set({ canvasLoading: true, canvasError: null });
    } else {
      set({ ...initialCanvasStoreData, workspaceId, canvasLoading: true });
    }

    try {
      const canvas = await canvasApi.getCanvas({ workspaceId });
      if (seq !== canvasRequestSeq || get().workspaceId !== workspaceId) {
        return;
      }
      if (canvas.workspaceId !== workspaceId) {
        throw new Error('白板与当前工作区不匹配，请重试。');
      }
      const draft = get();
      const scene = normalizeCanvasScene(canvas.scene);
      // A save replaces the whole board. Include persisted content even if a
      // local draft arrived before the read completed.
      const nodes = draft.dirty ? mergeDraft(canvas.nodes, draft.nodes) : canvas.nodes;
      const edges = draft.dirty ? mergeDraft(canvas.edges, draft.edges) : canvas.edges;
      if (draft.dirty) {
        scene.elements = resolveArrowBindings(mergeDraft(scene.elements, draft.scene.elements));
      }
      set({
        hydratedWorkspaceId: workspaceId,
        nodes,
        edges,
        scene,
        selectedElementIds: [],
        canvasLoading: false,
        lastSavedAt: canvas.updatedAt ?? null,
        saveStatus: !draft.dirty && canvasHasContent(nodes, edges, scene) ? 'saved' : 'idle',
      });
      if (draft.dirty) {
        get().scheduleSave();
      }
      void hydrateAssetUrls(workspaceId, nodes, set, get);
    } catch (error) {
      if (seq !== canvasRequestSeq || get().workspaceId !== workspaceId) {
        return;
      }
      set({
        canvasLoading: false,
        canvasError: toCommandError(error),
      });
    }
  },

  clearCanvas() {
    imageImportGeneration += 1;
    pendingImageImports = 0;
    for (const resolve of imageImportWaiters) resolve(false);
    imageImportWaiters = [];
    canvasRequestSeq += 1;
    hydrateSeq += 1;
    clearSaveTimer();
    pendingSave = null;
    dirtyRevision += 1;
    set({ ...initialCanvasStoreData });
  },

  createMarkdownCard(position) {
    return get().createCard('markdown', position);
  },

  createCard(kind, position) {
    const state = get();
    if (!canMutateCanvas(state)) {
      return null;
    }
    const workspaceId = state.workspaceId;
    const now = new Date().toISOString();
    const node: CanvasNode = {
      id: cryptoRandomId(),
      workspaceId,
      nodeType: kind,
      title: kind === 'markdown' ? '笔记' : '',
      contentMarkdown: kind === 'todo' ? '- [ ] ' : '',
      metadataJson: kind === 'markdown' ? undefined : JSON.stringify({ kind: 'studio-card' }),
      x: position?.x ?? 72 + get().nodes.length * 20,
      y: position?.y ?? 72 + get().nodes.length * 20,
      width: kind === 'todo' ? 308 : DEFAULT_MARKDOWN_WIDTH,
      height: kind === 'sticky' ? 174 : DEFAULT_MARKDOWN_HEIGHT,
      zIndex: nextZIndex(get().nodes),
      createdAt: now,
      updatedAt: now,
    };
    set({ nodes: [...get().nodes, node], canvasError: null });
    markDirty(set);
    get().scheduleSave();
    return node;
  },

  layoutResources(workspaceId, appIds, width, action) {
    const state = get();
    if (!canMutateCanvas(state) || state.workspaceId !== workspaceId || (!appIds.length && action !== 'attach')) return false;
    const grid = resourceGrid(appIds, width, state.nodes, state.scene);
    let nodes: CanvasNode[];
    if (action === 'attach') {
      const retained = restoreDetachedResources(clearDetachedTidyUndo(state.nodes, grid), grid, state.scene);
      const added = missingResources(workspaceId, retained, grid, state.scene);
      nodes = [...retained, ...added];
      if (!added.length && nodes.every((node, index) => node === state.nodes[index])) return false;
    } else {
      nodes = arrangeResources(state.nodes, grid, action === 'undo');
      if (nodes === state.nodes) return false;
    }
    set({ nodes });
    markDirty(set);
    get().scheduleSave();
    return true;
  },

  // A flow may omit detached apps, or lag one edit behind the store. Only
  // merge the geometry of nodes that finished moving or resizing.
  commitNodeGeometry(workspaceId, changes) {
    const state = get();
    if (!canMutateCanvas(state) || state.workspaceId !== workspaceId) return;
    const changed = new Map(changes.map((node) => [node.id, node]));
    const nodes = state.nodes.map((node) => {
      const flow = changed.get(node.id);
      if (!flow || flow.data.workspaceId !== workspaceId) return node;
      const { x, y, width, height } = toPersistedCanvasNode(flow, workspaceId);
      return { ...node, x, y, width, height, updatedAt: new Date().toISOString() };
    });
    set({ nodes });
    markDirty(set);
    get().scheduleSave();
  },

  updateNodeFields(nodeId, patch) {
    const state = get();
    if (!canMutateCanvas(state)) {
      return;
    }
    const workspaceId = state.workspaceId;
    const now = new Date().toISOString();
    let changed = false;
    const nodes = get().nodes.map((node) => {
      if (node.id !== nodeId || node.workspaceId !== workspaceId) {
        return node;
      }
      changed = true;
      return { ...node, ...patch, updatedAt: now };
    });
    if (!changed) {
      return;
    }
    set({ nodes });
    markDirty(set);
    get().scheduleSave();
  },

  setMarkdownFontSize(nodeId, size) {
    const state = get();
    if (!canMutateCanvas(state)) {
      return;
    }
    const workspaceId = state.workspaceId;
    const fontSize = isMarkdownFontSize(size) ? size : DEFAULT_MARKDOWN_FONT_SIZE;
    const now = new Date().toISOString();
    let changed = false;
    const nodes = get().nodes.map((node) => {
      if (node.id !== nodeId || node.workspaceId !== workspaceId || node.nodeType !== 'markdown') {
        return node;
      }
      const metadataJson = mergeMarkdownFontSize(node.metadataJson, fontSize);
      if (node.metadataJson === metadataJson) {
        return node;
      }
      changed = true;
      return { ...node, metadataJson, updatedAt: now };
    });
    if (!changed) {
      return;
    }
    set({ nodes });
    markDirty(set);
    get().scheduleSave();
  },

  deleteNodes(nodeIds) {
    const state = get();
    if (!canMutateCanvas(state) || nodeIds.length === 0) {
      return;
    }
    const workspaceId = state.workspaceId;
    const remove = new Set(nodeIds);
    for (const node of state.nodes) {
      if (resourceAppId(node)) remove.delete(node.id);
    }
    if (!remove.size) return;
    const nodes = get().nodes.filter((node) => node.workspaceId === workspaceId && !remove.has(node.id));
    const edges = get().edges.filter(
      (edge) => edge.workspaceId === workspaceId && !remove.has(edge.sourceNodeId) && !remove.has(edge.targetNodeId),
    );
    set({ nodes, edges });
    markDirty(set);
    get().scheduleSave();
  },

  applyFlowSnapshot(flowNodes, flowEdges) {
    const state = get();
    if (!canMutateCanvas(state)) {
      return;
    }
    const workspaceId = state.workspaceId;
    const existing = new Map(get().nodes.map((node) => [node.id, node]));
    const nodes = flowNodes
      .filter((node) => {
        const owner = (node.data as { workspaceId?: string } | undefined)?.workspaceId;
        return !owner || owner === workspaceId;
      })
      .map((node) => productNodeFromInput(workspaceId, toPersistedCanvasNode(node, workspaceId), existing.get(node.id)));

    const keepIds = new Set(nodes.map((node) => node.id));
    const edges = flowEdges
      ? flowEdges
          .filter((edge) => keepIds.has(edge.source) && keepIds.has(edge.target))
          .map((edge) => {
            const previous = get().edges.find((item) => item.id === edge.id);
            const input = toPersistedCanvasEdge(edge);
            const now = new Date().toISOString();
            return {
              id: input.id ?? previous?.id ?? cryptoRandomId(),
              workspaceId,
              sourceNodeId: input.sourceNodeId,
              targetNodeId: input.targetNodeId,
              label: input.label,
              edgeType: input.edgeType ?? previous?.edgeType ?? 'default',
              metadataJson: input.metadataJson ?? previous?.metadataJson,
              createdAt: previous?.createdAt ?? now,
              updatedAt: now,
            } satisfies CanvasEdge;
          })
      : get().edges.filter(
          (edge) => edge.workspaceId === workspaceId && keepIds.has(edge.sourceNodeId) && keepIds.has(edge.targetNodeId),
        );

    set({ nodes, edges });
    markDirty(set);
    get().scheduleSave();
  },

  setDrawingTool(tool) {
    if (!canMutateCanvas(get())) {
      return;
    }
    set({
      drawingTool: tool,
      selectedElementIds: tool === 'select' ? get().selectedElementIds : [],
    });
  },

  upsertSceneElements(elements) {
    const state = get();
    if (!canMutateCanvas(state) || elements.length === 0) {
      return;
    }
    const incoming = elements
      .map((element) => normalizeCanvasSceneElement(element))
      .filter((element): element is CanvasSceneElement => element !== null);
    if (incoming.length === 0) {
      return;
    }
    const next = new Map(get().scene.elements.map((element) => [element.id, element]));
    const resized = new Map<string, CanvasSceneElement>();
    for (const element of incoming) {
      const previous = next.get(element.id);
      if (previous?.type === 'rect' && element.type === 'rect' &&
          (previous.width !== element.width || previous.height !== element.height)) {
        resized.set(element.id, previous);
      }
      next.set(element.id, element);
    }
    set({
      scene: { ...state.scene, elements: resolveArrowBindings([...next.values()], next, resized) },
    });
    markDirty(set);
    get().scheduleSave();
  },

  removeSceneElements(elementIds) {
    const state = get();
    if (!canMutateCanvas(state) || elementIds.length === 0) {
      return;
    }
    const remove = new Set(elementIds);
    const elements = get().scene.elements.filter((element) => !remove.has(element.id));
    if (elements.length === get().scene.elements.length) {
      return;
    }
    set({
      scene: { ...state.scene, elements: resolveArrowBindings(elements) },
      selectedElementIds: get().selectedElementIds.filter((id) => !remove.has(id)),
    });
    markDirty(set);
    get().scheduleSave();
  },

  setSelectedElementIds(elementIds) {
    if (!canMutateCanvas(get())) {
      return;
    }
    set({ selectedElementIds: [...new Set(elementIds)] });
  },

  applyFlowEdges(flowEdges) {
    const state = get();
    if (!canMutateCanvas(state)) {
      return;
    }
    const workspaceId = state.workspaceId;
    const keepIds = new Set(get().nodes.map((node) => node.id));
    const edges = flowEdges
      .filter((edge) => keepIds.has(edge.source) && keepIds.has(edge.target))
      .map((edge) => {
        const previous = get().edges.find((item) => item.id === edge.id);
        const input = toPersistedCanvasEdge(edge);
        const now = new Date().toISOString();
        return {
          id: input.id ?? previous?.id ?? cryptoRandomId(),
          workspaceId,
          sourceNodeId: input.sourceNodeId,
          targetNodeId: input.targetNodeId,
          label: input.label,
          edgeType: input.edgeType ?? previous?.edgeType ?? 'default',
          metadataJson: input.metadataJson ?? previous?.metadataJson,
          createdAt: previous?.createdAt ?? now,
          updatedAt: now,
        } satisfies CanvasEdge;
      });
    set({ edges });
    markDirty(set);
    get().scheduleSave();
  },

  async addImageFromFile(file, source, position) {
    const state = get();
    if (!canMutateCanvas(state)) {
      return null;
    }
    const workspaceId = state.workspaceId;
    const seq = canvasRequestSeq;
    const stillActive = () => seq === canvasRequestSeq && hasHydratedCanvas(get());
    if (!isImageFile(file)) {
      set({ canvasError: { code: 'Validation', message: '只支持图片文件。' } });
      return null;
    }
    const finishImport = beginImageImport();
    let success = false;
    try {
      assertImageSize(file);
      const contentBase64 = await blobToBase64(file);
      if (!stillActive()) {
        return null;
      }
      const mimeType = file.type || 'image/png';
      const asset = await canvasApi.saveCanvasAsset({
        fileName: file.name || 'pasted-image.png',
        contentBase64,
        mimeType,
        source,
        workspaceId,
      });
      if (!stillActive()) {
        return null;
      }
      const now = new Date().toISOString();
      const node: CanvasNode = {
        id: cryptoRandomId(),
        workspaceId,
        nodeType: 'image',
        title: file.name || '图片',
        assetId: asset.id,
        x: position?.x ?? 96,
        y: position?.y ?? 96,
        width: DEFAULT_IMAGE_WIDTH,
        height: DEFAULT_IMAGE_HEIGHT,
        zIndex: nextZIndex(get().nodes),
        createdAt: now,
        updatedAt: now,
      };
      set({
        nodes: [...get().nodes, node],
        assetUrls: { ...get().assetUrls, [asset.id]: `data:${mimeType};base64,${contentBase64}` },
        canvasError: null,
      });
      markDirty(set);
      get().scheduleSave();
      success = true;
      return node;
    } catch (error) {
      if (!stillActive()) {
        return null;
      }
      set({ canvasError: toCommandError(error) });
      return null;
    } finally {
      finishImport(success);
    }
  },

  scheduleSave() {
    if (!canMutateCanvas(get()) || !get().dirty) {
      return;
    }
    clearSaveTimer();
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void get().flushSave();
    }, SAVE_DEBOUNCE_MS);
  },

  async flushSave() {
    const state = get();
    if (!hasHydratedCanvas(state) || !state.dirty) {
      return;
    }
    clearSaveTimer();
    const seq = canvasRequestSeq;
    // A switch can race a debounced save. Wait for that write before
    // flushing newer edits so an older snapshot cannot land last.
    if (pendingSave) {
      const { revision, done } = pendingSave;
      await done;
      if (seq === canvasRequestSeq && dirtyRevision !== revision) {
        await get().flushSave();
      }
      return;
    }
    const { workspaceId } = state;
    const revision = dirtyRevision;
    const nodes = state.nodes.filter((node) => node.workspaceId === workspaceId).map(toCanvasNodeInput);
    const edges = state.edges.filter((edge) => edge.workspaceId === workspaceId).map(toCanvasEdgeInput);
    const scene = normalizeCanvasScene(state.scene);
    set({ saveStatus: 'saving', canvasError: null });

    const done = saveSnapshot();
    pendingSave = { revision, done };
    try {
      await done;
    } finally {
      if (pendingSave?.done === done) {
        pendingSave = null;
      }
    }

    async function saveSnapshot() {
      try {
        const canvas = await canvasApi.saveCanvas({ workspaceId, nodes, edges, scene });
        if (seq !== canvasRequestSeq || get().workspaceId !== workspaceId) {
          return;
        }
        if (canvas.workspaceId !== workspaceId) {
          throw new Error('白板与当前工作区不匹配，请重试。');
        }
        if (dirtyRevision !== revision) {
          set({
            lastSavedAt: canvas.updatedAt ?? new Date().toISOString(),
            saveStatus: 'saving',
            dirty: true,
          });
          get().scheduleSave();
          return;
        }
        set({
          lastSavedAt: canvas.updatedAt ?? new Date().toISOString(),
          saveStatus: 'saved',
          dirty: false,
          nodes: canvas.nodes,
          edges: canvas.edges,
          scene: normalizeCanvasScene(canvas.scene ?? scene),
        });
      } catch (error) {
        if (seq !== canvasRequestSeq || get().workspaceId !== workspaceId) {
          return;
        }
        set({
          saveStatus: 'save-failed',
          canvasError: toCommandError(error),
          dirty: true,
        });
      }
    }
  },

  async retrySave() {
    if (!canMutateCanvas(get())) {
      return;
    }
    await get().flushSave();
  },

  reset() {
    get().clearCanvas();
  },
}));

async function hydrateAssetUrls(
  workspaceId: string,
  nodes: CanvasNode[],
  set: (partial: Partial<CanvasStoreData>) => void,
  get: () => CanvasStoreData,
) {
  const seq = ++hydrateSeq;
  const assetIds = [...new Set(nodes.map((node) => node.assetId).filter((id): id is string => Boolean(id)))];
  for (const assetId of assetIds) {
    if (get().assetUrls[assetId] || get().missingAssets[assetId]) {
      continue;
    }
    try {
      const content = await canvasApi.readCanvasAsset({ assetId });
      if (seq !== hydrateSeq || get().workspaceId !== workspaceId) {
        return;
      }
      set({ assetUrls: { ...get().assetUrls, [assetId]: content.dataUrl } });
    } catch {
      if (seq !== hydrateSeq || get().workspaceId !== workspaceId) {
        return;
      }
      set({ missingAssets: { ...get().missingAssets, [assetId]: true } });
    }
  }
}
