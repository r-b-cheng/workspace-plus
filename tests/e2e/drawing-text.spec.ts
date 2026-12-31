import { expect, test } from '@playwright/test';

import { createWorkspace, openMockApp } from './helpers';

test('缩放后按命中字符编辑多行文字，结束编辑立即复制，副本保留字体', async ({ page }) => {
  await openMockApp(page);
  await createWorkspace(page, '绘图文字');
  await page.getByRole('button', { name: '放大', exact: true }).click();
  await expect(page.locator('.studio-zoom span')).toHaveText('120%');
  await page.getByTestId('canvas-tool-text').click();
  await page.getByTestId('canvas-drawing-layer').click({ position: { x: 260, y: 262 } });
  const editor = page.getByTestId('canvas-drawing-text-input');
  await editor.fill('第一行\nABCD');
  await editor.press('Escape');
  await page.getByLabel('字体', { exact: true }).selectOption('mono');
  await page.getByLabel('字号', { exact: true }).selectOption('24');
  const drawings = page.locator('g.canvas-drawing-element');
  const bounds = await drawings.locator('rect').boundingBox();
  if (!bounds) throw new Error('绘图文字不可见');
  const row = bounds.y + bounds.height * 0.75;
  const advance = await drawings.locator('tspan').last().evaluate(line => line.getBoundingClientRect().width / 4);
  await page.mouse.click(bounds.x + advance, row);
  await expect(editor).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(editor).toHaveJSProperty('selectionStart', 5);
  await editor.press('Escape');
  await page.mouse.dblclick(bounds.x + advance * 3, row);
  await expect(editor).toHaveJSProperty('selectionStart', 7);
  await page.keyboard.insertText('!');
  await editor.press('Escape');
  await page.keyboard.press('Meta+d');
  await expect(drawings).toHaveCount(2);
  for (const drawing of await drawings.all()) {
    await expect(drawing.locator('text')).toHaveAttribute('font-family', /monospace/);
    await expect(drawing.locator('tspan').last()).toHaveText('ABC!D');
  }
});
