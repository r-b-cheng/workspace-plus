// MOCK ONLY — 不是 Windows 置前证据

import { expect, test } from '@playwright/test';

import { addInstalledApp, createWorkspace, openMockApp } from './helpers';

test('mock focus 返回 WindowClosed 时出现关闭提示和重开按钮', async ({ page }) => {
  await openMockApp(page);
  await createWorkspace(page, '关闭提示工作区');
  await addInstalledApp(page, 'app-chrome');
  await expect(page.getByTestId('canvas-resource-card')).toHaveAttribute('data-app-status', 'running');

  await page.evaluate(() => {
    if (!window.__E2E_MOCK_CONTROL__) {
      throw new Error('E2E mock control missing');
    }
    window.__E2E_MOCK_CONTROL__.failNextFocus = true;
  });

  await page.getByTestId('canvas-resource-card').getByRole('button', { name: /切换窗口/ }).click();

  await expect(page.getByTestId('window-closed-banner')).toBeVisible();
  await expect(page.getByTestId('window-closed-banner')).toContainText('当前任务没有可用窗口');
  await expect(page.getByTestId('canvas-resource-card').getByText('当前任务没有可用窗口', { exact: false })).toBeVisible();
  await expect(page.getByTestId('canvas-resource-card')).toHaveAttribute('data-app-status', 'closed');
  await expect(page.getByTestId('canvas-resource-card').getByRole('button', { name: /重新打开/ })).toBeVisible();

  await page.getByTestId('canvas-resource-card').getByRole('button', { name: /重新打开/ }).click();
  await expect(page.getByTestId('canvas-resource-card')).toHaveCount(1);
  await expect(page.getByTestId('canvas-resource-card')).toHaveAttribute('data-app-status', 'running');
});
