import { cryptoRandomId, DEFAULT_MARKDOWN_HEIGHT, DEFAULT_MARKDOWN_WIDTH } from './persist';
import { boundingBox, type Point } from './scene-transform';
import type { CanvasNode, CanvasScene, WorkspaceApp } from '@/lib/types';

export const RESOURCE_HEIGHT = 86;
export const RESOURCE_WIDTH = 292;
const GAP = 16;

// Only notes created as resource bindings belong to the grid. Older app_note
// nodes (including those with unrelated or malformed metadata) stay editable.
export function resourceBinding(node: CanvasNode): { workspaceAppId: string; beforeTidy?: Point; detached?: boolean } | undefined {
  if (node.nodeType !== 'app_note' || !node.metadataJson) return;
  try {
    const metadata = JSON.parse(node.metadataJson);
    if (metadata?.kind === 'workspace-resource' && typeof metadata.workspaceAppId === 'string' && metadata.workspaceAppId) {
      const before = metadata.beforeTidy;
      if (!Number.isFinite(before?.x) || !Number.isFinite(before?.y)) delete metadata.beforeTidy;
      return metadata;
    }
  } catch {
    return;
  }
}

export function resourceAppId(node: CanvasNode) {
  return resourceBinding(node)?.workspaceAppId;
}

export function appsForCanvas(workspaceId: string | null, apps: WorkspaceApp[]) {
  const byId = new Map<string, WorkspaceApp>();
  for (const app of apps) {
    if (app.workspaceId === workspaceId && app.id) byId.set(app.id, app);
  }
  return byId;
}

export type ResourceGrid = Map<string, Point>;

export function resourceGrid(
  appIds: string[],
  paneWidth: number,
  nodes: CanvasNode[],
  scene: CanvasScene,
): ResourceGrid {
  const stride = RESOURCE_WIDTH + GAP;
  const columns = Math.min(3, Math.max(1, Math.floor((paneWidth - 24 + GAP) / stride)));
  const span = stride * columns - GAP;
  const left = Math.max(12, Math.round((paneWidth - span) / 2));
  const height = Math.ceil(appIds.length / columns) * (RESOURCE_HEIGHT + GAP);
  const boxes = [
    ...nodes.filter((node) => !resourceAppId(node) || !appIds.includes(resourceAppId(node)!)).map((node) => ({
      x: node.x, y: node.y,
      width: node.width ?? DEFAULT_MARKDOWN_WIDTH,
      height: node.height ?? DEFAULT_MARKDOWN_HEIGHT,
    })),
    ...scene.elements.map(boundingBox),
  ];
  // Leave room above the cards for the resource heading and the shell controls.
  let top = 132;
  for (const box of boxes.sort((a, b) => a.y - b.y)) {
    if (box.x + box.width < left || box.x > left + span) continue;
    if (box.y < top + height && box.y + box.height > top - 64) {
      top = Math.ceil(box.y + box.height + 64);
    }
  }
  const positions = new Map<string, Point>();
  appIds.forEach((id, index) => positions.set(id, {
    x: left + index % columns * stride,
    y: top + Math.floor(index / columns) * (RESOURCE_HEIGHT + GAP),
  }));
  return positions;
}

export function missingResources(workspaceId: string, nodes: CanvasNode[], grid: ResourceGrid, scene?: CanvasScene) {
  const occupied = nodes.filter((node) => !resourceAppId(node) || grid.has(resourceAppId(node) ?? ''));
  const drawings = scene?.elements.map(boundingBox) ?? [];
  const existing = new Set(occupied.map(resourceAppId));
  const added: CanvasNode[] = [];
  const now = new Date().toISOString();
  for (const [workspaceAppId, point] of grid) {
    if (existing.has(workspaceAppId)) continue;
    // The user may already have dragged another resource into this slot.
    let y = point.y;
    while (occupied.some((node) =>
      node.x < point.x + RESOURCE_WIDTH && node.x + (node.width ?? DEFAULT_MARKDOWN_WIDTH) > point.x &&
      node.y < y + RESOURCE_HEIGHT && node.y + (node.height ?? DEFAULT_MARKDOWN_HEIGHT) > y,
    ) || drawings.some((box) =>
      box.x < point.x + RESOURCE_WIDTH && box.x + box.width > point.x &&
      box.y < y + RESOURCE_HEIGHT && box.y + box.height > y,
    )) {
      y += RESOURCE_HEIGHT + GAP;
    }
    const node: CanvasNode = {
      id: cryptoRandomId(),
      workspaceId,
      nodeType: 'app_note',
      metadataJson: JSON.stringify({ kind: 'workspace-resource', workspaceAppId }),
      x: point.x,
      y,
      width: RESOURCE_WIDTH,
      height: RESOURCE_HEIGHT,
      zIndex: 0,
      createdAt: now,
      updatedAt: now,
    };
    added.push(node);
    occupied.push(node);
  }
  return added;
}

export function clearDetachedTidyUndo(nodes: CanvasNode[], grid: ResourceGrid): CanvasNode[] {
  return nodes.map((node) => {
    const binding = resourceBinding(node);
    if (!binding || grid.has(binding.workspaceAppId) || (binding.detached && !binding.beforeTidy)) return node;
    const { beforeTidy: _beforeTidy, ...metadata } = binding;
    return { ...node, metadataJson: JSON.stringify({ ...metadata, detached: true }), updatedAt: new Date().toISOString() };
  });
}

export function restoreDetachedResources(nodes: CanvasNode[], grid: ResourceGrid, scene: CanvasScene): CanvasNode[] {
  const drawings = scene.elements.map(boundingBox);
  const placed = [...nodes];
  return nodes.map((node, index) => {
    const binding = resourceBinding(node);
    if (!binding?.detached || !grid.has(binding.workspaceAppId)) return node;
    const { detached: _detached, ...metadata } = binding;
    const width = node.width ?? RESOURCE_WIDTH;
    const height = node.height ?? RESOURCE_HEIGHT;
    let y = node.y;
    const occupied = placed.filter((other) => other !== node &&
      (!resourceAppId(other) || grid.has(resourceAppId(other)!)));
    while (occupied.some((other) =>
      other.x < node.x + width && other.x + (other.width ?? DEFAULT_MARKDOWN_WIDTH) > node.x &&
      other.y < y + height && other.y + (other.height ?? DEFAULT_MARKDOWN_HEIGHT) > y,
    ) || drawings.some((box) =>
      box.x < node.x + width && box.x + box.width > node.x &&
      box.y < y + height && box.y + box.height > y,
    )) y += height + GAP;
    const restored = { ...node, y, metadataJson: JSON.stringify(metadata), updatedAt: new Date().toISOString() };
    placed[index] = restored;
    return restored;
  });
}

export function arrangeResources(nodes: CanvasNode[], grid: ResourceGrid, undo: boolean) {
  if (undo && !nodes.some((node) => {
    const binding = resourceBinding(node);
    return binding?.beforeTidy && grid.has(binding.workspaceAppId);
  })) return nodes;
  let moved = false;
  const now = new Date().toISOString();
  const arranged = nodes.map((node) => {
    const binding = resourceBinding(node);
    if (!binding || (!undo && !grid.has(binding.workspaceAppId))) return node;
    const point = undo ? binding.beforeTidy : grid.get(binding.workspaceAppId);
    if (!point) return node;
    if (undo || node.x !== point.x || node.y !== point.y) moved = true;
    const beforeTidy = undo ? undefined : { x: node.x, y: node.y };
    return {
      ...node,
      x: point.x,
      y: point.y,
      metadataJson: JSON.stringify({ ...binding, beforeTidy }),
      updatedAt: now,
    };
  });
  // Repeating the shortcut on a tidy grid must preserve the last real undo.
  return moved ? arranged : nodes;
}
