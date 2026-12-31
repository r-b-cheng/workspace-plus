import { expect, test, type Locator } from '@playwright/test';

import { createWorkspace, openMockApp } from './helpers';

// WebKit may report the whole multiline SVG label for a tspan's bounding box.
function lineBounds(line: Locator) {
  return line.evaluate((span) => {
    const range = document.createRange();
    range.selectNodeContents(span.firstChild!);
    const { x, y, width, height } = range.getBoundingClientRect();
    return { x, y, width, height };
  });
}

test('缩放时按视觉位置命中纯 RTL 和混排文字', async ({ page }) => {
  await openMockApp(page);
  await createWorkspace(page, '文字方向');
  await page.getByRole('button', { name: '放大', exact: true }).click();
  await expect(page.locator('.studio-zoom span')).toHaveText('120%');
  await page.getByTestId('canvas-tool-text').click();
  await page.getByTestId('canvas-drawing-layer').click({ position: { x: 260, y: 262 } });
  const editor = page.getByTestId('canvas-drawing-text-input');
  await editor.fill('First line\nAאבB\nאבגד\nאב גד\nאב-גד');
  await editor.press('Escape');
  await page.getByLabel('字体', { exact: true }).selectOption('mono');
  await page.getByLabel('字号', { exact: true }).selectOption('32');
  const lines = page.locator('g.canvas-drawing-element tspan');
  const rtl = await lineBounds(lines.nth(2));
  const mixed = await lineBounds(lines.nth(1));
  const y = rtl.y + rtl.height / 2;
  await page.mouse.dblclick(rtl.x + rtl.width * 0.75, y);
  await expect(editor).toHaveJSProperty('selectionStart', 'First line\nAאבB\nא'.length);
  await editor.press('Escape');
  await page.mouse.click(rtl.x + rtl.width - 2, y);
  await page.keyboard.press('Enter');
  await expect(editor).toHaveJSProperty('selectionStart', 'First line\nAאבB\n'.length);
  await editor.press('Escape');
  await page.mouse.dblclick(mixed.x + mixed.width * 0.30, mixed.y + mixed.height / 2);
  await expect(editor).toHaveJSProperty('selectionStart', 'First line\nAאב'.length);
  for (const row of [3, 4]) {
    for (const [fraction, offset] of [[0.45, 3], [0.55, 2]]) {
      await editor.press('Escape');
      const bounds = await lineBounds(lines.nth(row));
      await page.mouse.dblclick(bounds.x + bounds.width * fraction, bounds.y + bounds.height / 2);
      const start = 'First line\nAאבB\nאבגד\n'.length + (row - 3) * 'אב גד\n'.length;
      await expect(editor).toHaveJSProperty('selectionStart', start + offset);
    }
  }
});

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
  const advance = (await lineBounds(drawings.locator('tspan').last())).width / 4;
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
