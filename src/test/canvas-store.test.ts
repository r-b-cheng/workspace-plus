import { MarkerType } from '@xyflow/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { canvasApi } from '@/features/api/canvas-api';
import { AppApiError } from '@/features/api/tauri-client';
import { flushCanvasBeforeClose, SAVE_DEBOUNCE_MS, useCanvasStore } from '@/features/canvas/store/canvas-store';
import type { Canvas } from '@/lib/types';
import { mockCanvas, mockCanvasEdge, mockCanvasNode } from '@/test/fixtures';

vi.mock('@/features/api/canvas-api', () => ({
  canvasApi: {
    getCanvas: vi.fn(),
    saveCanvas: vi.fn(),
    upsertCanvasNode: vi.fn(),
    deleteCanvasNode: vi.fn(),
    saveCanvasAsset: vi.fn(),
    readCanvasAsset: vi.fn(),
  },
}));

describe('canvas store 工作区隔离与保存重试', () => {
  beforeEach(() => {
    useCanvasStore.getState().reset();
    vi.mocked(canvasApi.getCanvas).mockReset();
    vi.mocked(canvasApi.saveCanvas).mockReset();
    vi.mocked(canvasApi.saveCanvasAsset).mockReset();
    vi.mocked(canvasApi.readCanvasAsset).mockReset();
    vi.mocked(canvasApi.readCanvasAsset).mockRejectedValue(new AppApiError('NotFound', 'asset not found'));
  });

  it('切换工作区 A/B 后节点互不串数据', async () => {
    const nodeA = mockCanvasNode({ id: 'n-a', workspaceId: 'ws-a', contentMarkdown: 'A' });
    const nodeB = mockCanvasNode({ id: 'n-b', workspaceId: 'ws-b', contentMarkdown: 'B' });
    vi.mocked(canvasApi.getCanvas).mockImplementation(async ({ workspaceId }) => {
      if (workspaceId === 'ws-a') {
        return mockCanvas({ workspaceId: 'ws-a', nodes: [nodeA] });
      }
      return mockCanvas({ workspaceId: 'ws-b', nodes: [nodeB] });
    });

    await useCanvasStore.getState().loadCanvas('ws-a');
    expect(useCanvasStore.getState().nodes.map((node) => node.id)).toEqual(['n-a']);
    expect(useCanvasStore.getState().nodes[0]?.contentMarkdown).toBe('A');

    await useCanvasStore.getState().loadCanvas('ws-b');
    expect(useCanvasStore.getState().workspaceId).toBe('ws-b');
    expect(useCanvasStore.getState().nodes.map((node) => node.id)).toEqual(['n-b']);
    expect(useCanvasStore.getState().nodes[0]?.contentMarkdown).toBe('B');
    expect(useCanvasStore.getState().nodes.some((node) => node.workspaceId === 'ws-a')).toBe(false);
  });

  it('较慢的工作区 A 响应不会覆盖已切到 B 的画布', async () => {
    const nodeA = mockCanvasNode({ id: 'n-a', workspaceId: 'ws-a' });
    const nodeB = mockCanvasNode({ id: 'n-b', workspaceId: 'ws-b' });
    let resolveA!: (canvas: Canvas) => void;
    const pendingA = new Promise<Canvas>((resolve) => {
      resolveA = resolve;
    });

    vi.mocked(canvasApi.getCanvas).mockImplementation(async ({ workspaceId }) => {
      if (workspaceId === 'ws-a') {
        return pendingA;
      }
      return mockCanvas({ workspaceId: 'ws-b', nodes: [nodeB] });
    });

    const loadA = useCanvasStore.getState().loadCanvas('ws-a');
    await useCanvasStore.getState().loadCanvas('ws-b');
    resolveA(mockCanvas({ workspaceId: 'ws-a', nodes: [nodeA] }));
    await loadA;

    expect(useCanvasStore.getState().workspaceId).toBe('ws-b');
    expect(useCanvasStore.getState().nodes.map((node) => node.id)).toEqual(['n-b']);
  });

  it('loadCanvas 未完成时本地已新建的卡片，get_canvas 回包不能清掉', async () => {
    let resolveCanvas!: (canvas: Canvas) => void;
    vi.mocked(canvasApi.getCanvas).mockImplementation(
      () =>
        new Promise<Canvas>((resolve) => {
          resolveCanvas = resolve;
        }),
    );

    const loadPromise = useCanvasStore.getState().loadCanvas('ws-1');
    await Promise.resolve();
    expect(useCanvasStore.getState().canvasLoading).toBe(true);

    const localCard = mockCanvasNode({
      id: 'local-new',
      workspaceId: 'ws-1',
      contentMarkdown: '本地新建',
    });
    useCanvasStore.setState({ nodes: [localCard], dirty: true });

    resolveCanvas(
      mockCanvas({
        workspaceId: 'ws-1',
        nodes: [mockCanvasNode({ id: 'server-old', workspaceId: 'ws-1', contentMarkdown: '服务端快照' })],
      }),
    );
    await loadPromise;

    expect(useCanvasStore.getState().nodes.map((node) => node.id)).toEqual(['server-old', 'local-new']);
    expect(useCanvasStore.getState().nodes[1]?.contentMarkdown).toBe('本地新建');
    expect(useCanvasStore.getState().dirty).toBe(true);
    expect(useCanvasStore.getState().canvasLoading).toBe(false);
  });

  it('读取失败后禁止编辑、自动保存和手动重试保存，重新加载后保留原有卡片、连线和绘图', async () => {
    const persisted = mockCanvas({
      nodes: [mockCanvasNode(), mockCanvasNode({ id: 'n-2' })],
      edges: [mockCanvasEdge()],
      scene: { version: 1, elements: [{ id: 'line', type: 'line', x1: 1, y1: 2, x2: 3, y2: 4 }] },
    });
    vi.mocked(canvasApi.getCanvas)
      .mockRejectedValueOnce(new Error('读取失败'))
      .mockResolvedValueOnce(persisted);
    vi.mocked(canvasApi.saveCanvas).mockResolvedValueOnce(persisted);
    const store = useCanvasStore.getState();
    await store.loadCanvas('ws-1');

    expect(store.createMarkdownCard()).toBeNull();
    store.applyFlowSnapshot([]);
    store.applyFlowEdges([]);
    store.setDrawingTool('pen');
    store.upsertSceneElements(persisted.scene.elements);
    const image = new File(['image'], 'shot.png', { type: 'image/png' });
    expect(await store.addImageFromFile(image, 'clipboard')).toBeNull();
    expect(canvasApi.saveCanvasAsset).not.toHaveBeenCalled();
    await store.retrySave();
    expect(useCanvasStore.getState()).toMatchObject({
      canvasError: { message: '读取失败' },
      dirty: false,
      drawingTool: 'select',
      nodes: [],
      scene: { elements: [] },
    });
    expect(canvasApi.saveCanvas).not.toHaveBeenCalled();

    await store.loadCanvas('ws-1');
    expect(useCanvasStore.getState().canvasError).toBeNull();
    store.updateNodeFields('n-1', { contentMarkdown: '修改' });
    await store.flushSave();
    expect(canvasApi.saveCanvas).toHaveBeenCalledTimes(1);
    expect(canvasApi.saveCanvas).toHaveBeenCalledWith({
      workspaceId: 'ws-1',
      nodes: [expect.objectContaining({ id: 'n-1', contentMarkdown: '修改' }), expect.objectContaining({ id: 'n-2' })],
      edges: [expect.objectContaining({ id: 'e-1' })],
      scene: { ...persisted.scene, version: 2 },
    });
  });

  it('读取中出现本地草稿时，读取失败和切换都不能覆盖草稿或写入未加载的画布', async () => {
    const persisted = mockCanvas({ nodes: [mockCanvasNode()] });
    const draft = mockCanvasNode({ id: 'draft', contentMarkdown: '草稿' });
    vi.mocked(canvasApi.getCanvas)
      .mockRejectedValueOnce(new Error('读取失败'))
      .mockResolvedValueOnce(persisted);
    vi.mocked(canvasApi.saveCanvas).mockResolvedValueOnce(mockCanvas({ nodes: [...persisted.nodes, draft] }));
    const store = useCanvasStore.getState();
    const loading = store.loadCanvas('ws-1');
    useCanvasStore.setState({ nodes: [draft], dirty: true });
    await loading;

    vi.useFakeTimers();
    try {
      store.scheduleSave();
      await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
      await store.flushSave();
      await store.retrySave();
      await store.loadCanvas('ws-2');
      expect(useCanvasStore.getState()).toMatchObject({ workspaceId: 'ws-1', nodes: [draft], dirty: true });
      expect(canvasApi.saveCanvas).not.toHaveBeenCalled();
      expect(canvasApi.getCanvas).toHaveBeenCalledTimes(1);

      await store.loadCanvas('ws-1');
      await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
      expect(canvasApi.saveCanvas).toHaveBeenCalledTimes(1);
      expect(vi.mocked(canvasApi.saveCanvas).mock.calls[0][0].nodes.map((node) => node.id)).toEqual(['n-1', 'draft']);
      expect(useCanvasStore.getState().dirty).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('切换工作区时等待已有保存，最新草稿保存失败则留在原工作区供重试', async () => {
    const original = mockCanvas({ nodes: [mockCanvasNode()] });
    const saved = mockCanvas({ nodes: [mockCanvasNode({ contentMarkdown: '最新草稿' })] });
    vi.mocked(canvasApi.getCanvas)
      .mockResolvedValueOnce(original)
      .mockRejectedValueOnce(new Error('工作区 2 读取失败'))
      .mockResolvedValueOnce(saved);
    let finishSave!: (canvas: Canvas) => void;
    vi.mocked(canvasApi.saveCanvas)
      .mockReturnValueOnce(new Promise<Canvas>((resolve) => {
        finishSave = resolve;
      }))
      .mockRejectedValueOnce(new Error('保存失败'))
      .mockResolvedValueOnce(saved);
    const store = useCanvasStore.getState();
    await store.loadCanvas('ws-1');
    store.updateNodeFields('n-1', { contentMarkdown: '第一次编辑' });
    const firstSave = store.flushSave();
    store.updateNodeFields('n-1', { contentMarkdown: '最新草稿' });
    const switching = store.loadCanvas('ws-2');
    expect(canvasApi.saveCanvas).toHaveBeenCalledTimes(1);
    finishSave(original);
    await Promise.all([firstSave, switching]);
    expect(canvasApi.getCanvas).toHaveBeenCalledTimes(1);
    expect(useCanvasStore.getState()).toMatchObject({
      workspaceId: 'ws-1',
      canvasLoading: false,
      dirty: true,
      saveStatus: 'save-failed',
      nodes: [{ contentMarkdown: '最新草稿' }],
    });

    await store.loadCanvas('ws-1');
    expect(canvasApi.getCanvas).toHaveBeenCalledTimes(1);
    await store.retrySave();
    expect(canvasApi.saveCanvas).toHaveBeenLastCalledWith(expect.objectContaining({
      workspaceId: 'ws-1',
      nodes: [expect.objectContaining({ contentMarkdown: '最新草稿' })],
    }));
    await store.loadCanvas('ws-2');
    expect(store.createMarkdownCard()).toBeNull();
    await store.retrySave();
    expect(canvasApi.saveCanvas).toHaveBeenCalledTimes(3);
    await store.loadCanvas('ws-1');
    expect(useCanvasStore.getState().nodes).toEqual(saved.nodes);
  });

  it('图片资源写入迟于画布保存时等待导入再保存原工作区', async () => {
    vi.mocked(canvasApi.getCanvas).mockImplementation(async ({ workspaceId }) => mockCanvas({ workspaceId }));
    let finishAsset!: (asset: Awaited<ReturnType<typeof canvasApi.saveCanvasAsset>>) => void;
    vi.mocked(canvasApi.saveCanvasAsset).mockReturnValueOnce(new Promise((resolve) => {
      finishAsset = resolve;
    }));
    const store = useCanvasStore.getState();
    await store.loadCanvas('ws-1');
    const note = store.createMarkdownCard()!;
    const importing = store.addImageFromFile(new File(['image'], 'shot.png', { type: 'image/png' }), 'clipboard');
    const switching = store.loadCanvas('ws-2');
    await vi.waitFor(() => expect(canvasApi.saveCanvasAsset).toHaveBeenCalledTimes(1));
    expect(useCanvasStore.getState().workspaceId).toBe('ws-1');
    expect(canvasApi.getCanvas).toHaveBeenCalledTimes(1);
    vi.mocked(canvasApi.saveCanvas).mockImplementation(async ({ workspaceId, nodes }) => mockCanvas({ workspaceId, nodes: nodes as Canvas['nodes'] }));
    finishAsset({ id: 'asset-1', assetType: 'canvas_image', fileName: 'shot.png', mimeType: 'image/png', storagePath: 'asset-1.png', source: 'clipboard', createdAt: '2026-08-21T10:00:00Z' });
    const image = await importing;
    await switching;
    expect(image).toMatchObject({ workspaceId: 'ws-1', assetId: 'asset-1' });
    expect(canvasApi.saveCanvas).toHaveBeenLastCalledWith(expect.objectContaining({
      workspaceId: 'ws-1',
      nodes: [expect.objectContaining({ id: note.id }), expect.objectContaining({ assetId: 'asset-1' })],
    }));
    expect(useCanvasStore.getState().workspaceId).toBe('ws-2');
  });

  it('退出等待图片写入时发生错误，干净画布也应保留报错供重试', async () => {
    vi.mocked(canvasApi.getCanvas).mockResolvedValueOnce(mockCanvas({ workspaceId: 'ws-1' }));
    vi.mocked(canvasApi.saveCanvasAsset).mockRejectedValueOnce(new Error('写入失败'));
    const store = useCanvasStore.getState();
    await store.loadCanvas('ws-1');
    const importing = store.addImageFromFile(new File(['image'], 'shot.png', { type: 'image/png' }), 'clipboard');
    expect(await flushCanvasBeforeClose()).toBe(false);
    expect(await importing).toBeNull();
    expect(useCanvasStore.getState().canvasError?.message).toBe('写入失败');
    expect(await flushCanvasBeforeClose()).toBe(true);
  });

  it('切换干净画布时等待已接受的图片写入后再保存', async () => {
    vi.mocked(canvasApi.getCanvas).mockImplementation(async ({ workspaceId }) => mockCanvas({ workspaceId }));
    let finishAsset!: (asset: Awaited<ReturnType<typeof canvasApi.saveCanvasAsset>>) => void;
    vi.mocked(canvasApi.saveCanvasAsset).mockReturnValueOnce(new Promise((resolve) => {
      finishAsset = resolve;
    }));
    const store = useCanvasStore.getState();
    await store.loadCanvas('ws-1');
    const importing = store.addImageFromFile(new File(['image'], 'shot.png', { type: 'image/png' }), 'clipboard');
    const switching = store.loadCanvas('ws-2');
    await vi.waitFor(() => expect(canvasApi.saveCanvasAsset).toHaveBeenCalledTimes(1));
    expect(useCanvasStore.getState().workspaceId).toBe('ws-1');
    vi.mocked(canvasApi.saveCanvas).mockImplementation(async ({ workspaceId, nodes }) => mockCanvas({ workspaceId, nodes: nodes as Canvas['nodes'] }));
    finishAsset({ id: 'asset-2', assetType: 'canvas_image', fileName: 'shot.png', mimeType: 'image/png', storagePath: 'asset-2.png', source: 'clipboard', createdAt: '2026-08-21T10:00:00Z' });
    await importing;
    await switching;
    expect(canvasApi.saveCanvas).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'ws-1', nodes: [expect.objectContaining({ assetId: 'asset-2' })] }));
    expect(useCanvasStore.getState().workspaceId).toBe('ws-2');
  });

  it('切换保存期间完成的图片导入会随原工作区一起保存', async () => {
    vi.mocked(canvasApi.getCanvas).mockImplementation(async ({ workspaceId }) => mockCanvas({ workspaceId }));
    vi.mocked(canvasApi.saveCanvasAsset).mockResolvedValueOnce({
      id: 'asset-1',
      assetType: 'canvas_image',
      fileName: 'shot.png',
      mimeType: 'image/png',
      storagePath: 'asset-1.png',
      source: 'clipboard',
      createdAt: '2026-08-21T10:00:00Z',
    });
    let finishSave!: (canvas: Canvas) => void;
    vi.mocked(canvasApi.saveCanvas).mockReturnValueOnce(new Promise<Canvas>((resolve) => {
      finishSave = resolve;
    }));

    const store = useCanvasStore.getState();
    await store.loadCanvas('ws-1');
    const note = store.createMarkdownCard()!;
    const importing = store.addImageFromFile(new File(['image'], 'shot.png', { type: 'image/png' }), 'clipboard');
    const switching = store.loadCanvas('ws-2');
    const image = await importing;
    expect(image).toMatchObject({ workspaceId: 'ws-1', assetId: 'asset-1' });
    expect(canvasApi.saveCanvas).toHaveBeenCalledTimes(1);
    finishSave(mockCanvas({ nodes: [note, image!] }));
    await switching;

    expect(canvasApi.saveCanvas).toHaveBeenCalledTimes(1);
    expect(canvasApi.saveCanvas).toHaveBeenLastCalledWith(expect.objectContaining({
      workspaceId: 'ws-1',
      nodes: [expect.objectContaining({ id: note.id }), expect.objectContaining({ assetId: 'asset-1' })],
    }));
    expect(useCanvasStore.getState()).toMatchObject({ workspaceId: 'ws-2', nodes: [], dirty: false });
  });

  it('重新读取时返回错误工作区，旧的加载状态不能继续授权保存', async () => {
    vi.mocked(canvasApi.getCanvas)
      .mockResolvedValueOnce(mockCanvas())
      .mockResolvedValueOnce(mockCanvas({ workspaceId: 'ws-2' }));
    const store = useCanvasStore.getState();
    await store.loadCanvas('ws-1');
    await store.loadCanvas('ws-1');
    expect(useCanvasStore.getState().workspaceId).toBe('ws-1');
    expect(useCanvasStore.getState().canvasError).toBeTruthy();
    expect(store.createMarkdownCard()).toBeNull();
    await store.retrySave();
    expect(canvasApi.saveCanvas).not.toHaveBeenCalled();
  });

  it('自动保存前退出时立即写入，失败阻止退出，手动重试成功后可退出', async () => {
    vi.mocked(canvasApi.getCanvas).mockResolvedValue(mockCanvas({ workspaceId: 'ws-1', nodes: [], edges: [] }));
    vi.mocked(canvasApi.saveCanvas)
      .mockRejectedValueOnce(new AppApiError('Internal', 'disk full'))
      .mockResolvedValueOnce(
        mockCanvas({
          workspaceId: 'ws-1',
          nodes: [mockCanvasNode({ id: 'created', workspaceId: 'ws-1' })],
          updatedAt: '2026-08-20T12:00:00Z',
        }),
      );

    await useCanvasStore.getState().loadCanvas('ws-1');
    const created = useCanvasStore.getState().createMarkdownCard();
    expect(created?.workspaceId).toBe('ws-1');

    expect(await flushCanvasBeforeClose()).toBe(false);
    expect(useCanvasStore.getState().saveStatus).toBe('save-failed');
    expect(useCanvasStore.getState().dirty).toBe(true);

    await useCanvasStore.getState().retrySave();
    expect(useCanvasStore.getState().saveStatus).toBe('saved');
    expect(useCanvasStore.getState().lastSavedAt).toBe('2026-08-20T12:00:00Z');
    expect(await flushCanvasBeforeClose()).toBe(true);
    expect(canvasApi.saveCanvas).toHaveBeenCalledTimes(2);
  });

  it('applyFlowEdges 增加一条边并会 saveCanvas', async () => {
    const nodeA = mockCanvasNode({ id: 'n-1', workspaceId: 'ws-1' });
    const nodeB = mockCanvasNode({ id: 'n-2', workspaceId: 'ws-1', x: 360 });
    vi.mocked(canvasApi.getCanvas).mockResolvedValue(
      mockCanvas({ workspaceId: 'ws-1', nodes: [nodeA, nodeB], edges: [] }),
    );
    vi.mocked(canvasApi.saveCanvas).mockResolvedValue(
      mockCanvas({
        workspaceId: 'ws-1',
        nodes: [nodeA, nodeB],
        edges: [
          mockCanvasEdge({
            id: 'e-new',
            workspaceId: 'ws-1',
            sourceNodeId: 'n-1',
            targetNodeId: 'n-2',
          }),
        ],
        updatedAt: '2026-08-21T06:00:00Z',
      }),
    );

    await useCanvasStore.getState().loadCanvas('ws-1');
    useCanvasStore.getState().applyFlowEdges([
      {
        id: 'e-new',
        source: 'n-1',
        target: 'n-2',
        sourceHandle: 'right',
        targetHandle: 'left',
        type: 'smoothstep',
        markerEnd: { type: MarkerType.ArrowClosed },
      },
    ]);

    expect(useCanvasStore.getState().edges).toHaveLength(1);
    expect(useCanvasStore.getState().edges[0]).toMatchObject({
      id: 'e-new',
      workspaceId: 'ws-1',
      sourceNodeId: 'n-1',
      targetNodeId: 'n-2',
      edgeType: 'smoothstep',
    });
    expect(JSON.parse(useCanvasStore.getState().edges[0]?.metadataJson ?? '{}')).toEqual({
      markerEnd: 'arrowclosed',
      sourceHandle: 'right',
      targetHandle: 'left',
    });
    expect(useCanvasStore.getState().dirty).toBe(true);

    await useCanvasStore.getState().flushSave();
    expect(canvasApi.saveCanvas).toHaveBeenCalledTimes(1);
    expect(canvasApi.saveCanvas).toHaveBeenCalledWith({
      workspaceId: 'ws-1',
      nodes: expect.any(Array),
      edges: [
        expect.objectContaining({
          id: 'e-new',
          sourceNodeId: 'n-1',
          targetNodeId: 'n-2',
          edgeType: 'smoothstep',
          metadataJson: '{"markerEnd":"arrowclosed","sourceHandle":"right","targetHandle":"left"}',
        }),
      ],
      scene: { version: 2, elements: [] },
    });
    expect(useCanvasStore.getState().saveStatus).toBe('saved');
  });

  it('setMarkdownFontSize 合并已有 metadata 并会 saveCanvas', async () => {
    const node = mockCanvasNode({
      id: 'n-1',
      workspaceId: 'ws-1',
      metadataJson: '{"pinned":true}',
    });
    vi.mocked(canvasApi.getCanvas).mockResolvedValue(mockCanvas({ workspaceId: 'ws-1', nodes: [node], edges: [] }));
    vi.mocked(canvasApi.saveCanvas).mockResolvedValue(
      mockCanvas({
        workspaceId: 'ws-1',
        nodes: [
          mockCanvasNode({
            id: 'n-1',
            workspaceId: 'ws-1',
            metadataJson: '{"pinned":true,"fontSize":16}',
          }),
        ],
        updatedAt: '2026-08-21T07:00:00Z',
      }),
    );

    await useCanvasStore.getState().loadCanvas('ws-1');
    useCanvasStore.getState().setMarkdownFontSize('n-1', 16);

    expect(JSON.parse(useCanvasStore.getState().nodes[0]?.metadataJson ?? '{}')).toEqual({
      pinned: true,
      fontSize: 16,
    });
    expect(useCanvasStore.getState().dirty).toBe(true);

    await useCanvasStore.getState().flushSave();
    expect(canvasApi.saveCanvas).toHaveBeenCalledTimes(1);
    const payload = vi.mocked(canvasApi.saveCanvas).mock.calls[0]?.[0];
    expect(payload?.workspaceId).toBe('ws-1');
    expect(JSON.parse(payload?.nodes[0]?.metadataJson ?? '{}')).toEqual({
      pinned: true,
      fontSize: 16,
    });
    expect(useCanvasStore.getState().saveStatus).toBe('saved');
  });

  it('setMarkdownFontSize 非法字号回落 13，不改图片卡片', async () => {
    const markdown = mockCanvasNode({
      id: 'n-md',
      workspaceId: 'ws-1',
      metadataJson: '{"fontSize":20,"note":"keep"}',
    });
    const image = mockCanvasNode({
      id: 'n-img',
      workspaceId: 'ws-1',
      nodeType: 'image',
      metadataJson: '{"alt":"cover"}',
    });
    vi.mocked(canvasApi.getCanvas).mockResolvedValue(
      mockCanvas({ workspaceId: 'ws-1', nodes: [markdown, image], edges: [] }),
    );

    await useCanvasStore.getState().loadCanvas('ws-1');
    useCanvasStore.getState().setMarkdownFontSize('n-md', 99);
    useCanvasStore.getState().setMarkdownFontSize('n-img', 24);

    const nodes = useCanvasStore.getState().nodes;
    expect(JSON.parse(nodes.find((node) => node.id === 'n-md')?.metadataJson ?? '{}')).toEqual({
      fontSize: 13,
      note: 'keep',
    });
    expect(JSON.parse(nodes.find((node) => node.id === 'n-img')?.metadataJson ?? '{}')).toEqual({
      alt: 'cover',
    });
  });
});
