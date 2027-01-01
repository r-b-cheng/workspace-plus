// MOCK ONLY — 不是 Windows 置前证据

import { expect, test } from '@playwright/test';

import { createWorkspace, imageNodes, markdownNodes, openMockApp, TINY_PNG_BASE64, waitForSaveState } from './helpers';

test('Markdown 编辑保留数字，预览显示嵌套列表并限制长内容宽度', async ({ page }) => {
  await openMockApp(page);
  await createWorkspace(page, '白板工作区');
  await page.getByTestId('create-markdown-card-button').click();
  const card = markdownNodes(page);
  await card.locator('select').selectOption('24');
  await card.locator('[data-testid^="markdown-toggle-"]').click();
  const editor = card.locator('.cm-content');
  await editor.pressSequentially('12345678');
  await expect(editor).toHaveText('12345678');
  await expect(page.getByTestId('canvas-tool-select')).toHaveAttribute('aria-pressed', 'true');

  const long = 'word'.repeat(40);
  await editor.fill([
    '- item', '  - nested', '    1. numbered', '- [x] done', '',
    long, '', '    ' + long, '', '| a | b | c | d |', '| - | - | - | - |', '| ' + long + ' | b | c | d |',
  ].join('\n'));
  await editor.press('Escape');
  const preview = card.locator('.canvas-markdown-preview');
  await expect(preview.locator(':scope > ul > li').first()).toHaveCSS('list-style-type', 'disc');
  await expect(preview.locator('ul ul > li')).toHaveCSS('list-style-type', 'circle');
  await expect(preview.locator('ol > li')).toHaveCSS('list-style-type', 'decimal');
  await expect(preview.locator('.task-list-item')).toHaveCSS('list-style-type', 'none');
  await expect(preview.getByRole('checkbox')).toBeChecked();
  await expect(preview.locator('table')).toBeVisible();
  await expect(preview.locator('pre')).toHaveCSS('overflow-x', 'auto');
  expect(await preview.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await preview.hover();
  await page.mouse.wheel(0, 120);
  await expect.poll(() => preview.evaluate(node => node.parentElement!.scrollTop)).toBeGreaterThan(0);
  await expect(page.locator('.studio-zoom span')).toHaveText('100%');
});

test('白板可以新建 Markdown，并走得到图片资源路径', async ({ page }) => {
  await openMockApp(page);
  await createWorkspace(page, '白板工作区');
  await expect(page.getByTestId('create-markdown-card-button')).toBeEnabled();

  await page.getByTestId('create-markdown-card-button').click();
  await expect(markdownNodes(page)).toHaveCount(1);

  await page.locator('[data-testid^="markdown-toggle-"]').click();
  const editor = page.getByTestId('markdown-editor').locator('.cm-content');
  await editor.click();
  await editor.fill('# 验收笔记');
  await page.locator('[data-testid^="markdown-toggle-"]').click();
  await expect(page.locator('[data-testid^="markdown-preview-"]')).toContainText('验收笔记');
  await waitForSaveState(page, 'saved');

  await page.evaluate(async ([fileName, contentBase64]) => {
    if (typeof window.__E2E_ADD_IMAGE__ !== 'function') {
      throw new Error('E2E image hook missing');
    }
    await window.__E2E_ADD_IMAGE__(fileName, contentBase64, 'image/png');
  }, ['note.png', TINY_PNG_BASE64] as const);

  await expect(imageNodes(page)).toHaveCount(1);
  await expect(imageNodes(page).locator('img')).toBeVisible();
  await waitForSaveState(page, 'saved');
});
