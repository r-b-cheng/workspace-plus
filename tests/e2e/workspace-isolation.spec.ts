// MOCK ONLY — 不是 Windows 置前证据

import { expect, test } from '@playwright/test';

import {
  addInstalledApp,
  createWorkspace,
  markdownNodes,
  openMockApp,
  waitForSaveState,
  workspaceListItem,
} from './helpers';

test('切换任务分别恢复资源、白板和画布视角', async ({ page }) => {
  await openMockApp(page);
  await createWorkspace(page, '工作区 A');
  await addInstalledApp(page, 'app-chrome');
  await expect(page.getByTestId('canvas-resource-card')).toContainText('Chrome');

  await page.getByTestId('create-markdown-card-button').click();
  await page.locator('[data-testid^="markdown-toggle-"]').click();
  await page.getByTestId('markdown-editor').locator('.cm-content').fill('# A 的笔记');
  await page.locator('[data-testid^="markdown-toggle-"]').click();
  await waitForSaveState(page, 'saved');
  const viewport = page.locator('.react-flow__viewport');
  const zoom = page.locator('.studio-zoom span');
  await page.getByRole('button', { name: '放大', exact: true }).click();
  await expect(zoom).toHaveText('120%');
  const position = await viewport.evaluate((view) => view.style.transform);
  await page.getByTestId('canvas-tool-pen').click();
  const layer = page.getByTestId('canvas-drawing-layer');
  const box = await layer.boundingBox();
  if (!box) throw new Error('绘图层不可见');
  await page.mouse.move(box.x + 75, box.y + 310);
  await page.mouse.down();
  await page.mouse.move(box.x + 148, box.y + 377, { steps: 4 });
  await page.mouse.up();
  const drawing = layer.locator('[data-testid^="canvas-drawing-element-"]').first();
  await expect(drawing).toBeAttached();
  const path = await drawing.getAttribute('d');
  expect(path).toBeTruthy();

  await createWorkspace(page, '工作区 B');
  await expect(zoom).toHaveText('100%');
  await expect(drawing).not.toBeAttached();
  await expect(page.getByTestId('canvas-resource-card')).toHaveCount(0);
  await expect(markdownNodes(page)).toHaveCount(0);

  await addInstalledApp(page, 'app-code');
  await expect(page.getByTestId('canvas-resource-card')).toContainText('VS Code');

  await page.getByTestId('create-markdown-card-button').click();
  await page.locator('[data-testid^="markdown-toggle-"]').click();
  await page.getByTestId('markdown-editor').locator('.cm-content').fill('# B 的笔记');
  await page.locator('[data-testid^="markdown-toggle-"]').click();
  await expect(page.locator('[data-testid^="markdown-preview-"]')).toContainText('B 的笔记');
  await waitForSaveState(page, 'saved');

  await workspaceListItem(page, '工作区 A').click();
  await expect(page.getByTestId('current-workspace-title')).toHaveText('工作区 A');
  await expect(zoom).toHaveText('120%');
  expect(await viewport.evaluate((view) => view.style.transform)).toBe(position);
  await expect(drawing).toHaveAttribute('d', path!);
  await expect(page.getByTestId('canvas-resource-card')).toHaveCount(1);
  await expect(page.getByTestId('canvas-resource-card')).toContainText('Chrome');
  await expect(markdownNodes(page)).toHaveCount(1);
  await expect(page.locator('[data-testid^="markdown-preview-"]')).toContainText('A 的笔记');
});
