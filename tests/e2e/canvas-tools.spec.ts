// MOCK ONLY — 不是 Windows 置前证据

import { expect, test } from '@playwright/test';

import { createWorkspace, openMockApp, openQuickSwitchViaHook } from './helpers';

test('数字键切换绘图模式，跳过组合键、菜单、弹窗和绘图文字', async ({ page }) => {
  await openMockApp(page);
  await createWorkspace(page, '画布工具');
  await expect(page.getByTestId('create-workspace-dialog')).toHaveCount(0);
  const canvas = page.getByTestId('workspace-canvas');
  await page.getByTestId('current-workspace-title').click();
  await page.keyboard.press('3');
  await expect(canvas).toHaveAttribute('data-canvas-drawing-tool', 'select');
  await page.getByTestId('manage-resources-button').click();
  const search = page.getByTestId('workspace-search-input');
  await search.pressSequentially('34');
  await expect(search).toHaveValue('34');
  await search.press('Escape');
  await canvas.focus();
  await page.keyboard.press('2');
  await expect(canvas).toHaveAttribute('data-hand', 'true');
  for (const [key, tool] of Object.entries({
    1: 'select', 3: 'pen', 4: 'text', 5: 'arrow', 6: 'line', 7: 'rect', 8: 'ellipse',
  })) {
    await page.keyboard.press(key);
    await expect(canvas).toHaveAttribute('data-hand', 'false');
    await expect(canvas).toHaveAttribute('data-canvas-drawing-tool', tool);
  }
  for (const key of ['Control+3', 'Meta+3', 'Shift+3', 'Alt+3']) await page.keyboard.press(key);
  await canvas.dispatchEvent('keydown', { key: '3', isComposing: true });
  await canvas.dispatchEvent('keydown', { key: '3', repeat: true });
  await expect(canvas).toHaveAttribute('data-canvas-drawing-tool', 'ellipse');
  await page.getByTestId('canvas-tool-shapes').click();
  await expect(page.getByTestId('canvas-tool-rect')).toHaveAttribute('aria-keyshortcuts', '7');
  await page.keyboard.press('3');
  await expect(canvas).toHaveAttribute('data-canvas-drawing-tool', 'ellipse');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('canvas-tool-text')).toHaveAttribute('aria-keyshortcuts', '4 T');
  await page.keyboard.press('4');
  await page.getByTestId('canvas-drawing-layer').click({ position: { x: 260, y: 262 } });
  const editor = page.getByTestId('canvas-drawing-text-input');
  await editor.pressSequentially('12345678');
  await expect(editor).toHaveValue('12345678');
  await editor.press('Escape');
  await openQuickSwitchViaHook(page);
  await page.keyboard.press('3');
  await expect(page.getByTestId('quick-switch-input')).toHaveValue('3');
  await page.getByTestId('quick-switch-backdrop').focus();
  await page.keyboard.press('4');
  await expect(canvas).toHaveAttribute('data-canvas-drawing-tool', 'select');
});
