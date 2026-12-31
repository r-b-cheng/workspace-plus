import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import { canvasApi } from '@/features/api/canvas-api';
import { WhiteboardPanel } from '@/features/canvas/components/whiteboard-panel';
import { useCanvasStore } from '@/features/canvas/store/canvas-store';
import { mockCanvas } from '@/test/fixtures';

vi.mock('@/features/api/canvas-api', () => ({
  canvasApi: { getCanvas: vi.fn(), saveCanvas: vi.fn() },
}));

it('加载失败时白板禁用编辑，点击重新加载后只为当前工作区恢复编辑', async () => {
  const user = userEvent.setup();
  useCanvasStore.getState().reset();
  vi.mocked(canvasApi.getCanvas)
    .mockRejectedValueOnce(new Error('读取失败'))
    .mockResolvedValueOnce(mockCanvas());
  await useCanvasStore.getState().loadCanvas('ws-1');
  const { rerender } = render(<WhiteboardPanel workspaceId="ws-1" />);

  expect(screen.getByRole('alert')).toHaveTextContent('读取失败');
  expect(screen.queryByTestId('workspace-canvas')).not.toBeInTheDocument();
  expect(screen.getByTestId('create-markdown-card-button')).toBeDisabled();
  expect(screen.getByTestId('whiteboard-more-button')).toBeDisabled();
  expect(screen.getByTestId('canvas-tool-pen')).toBeDisabled();

  await user.click(screen.getByRole('button', { name: '重新加载白板' }));
  expect(canvasApi.getCanvas).toHaveBeenCalledTimes(2);
  expect(canvasApi.getCanvas).toHaveBeenLastCalledWith({ workspaceId: 'ws-1' });
  expect(await screen.findByTestId('workspace-canvas')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByTestId('create-markdown-card-button')).toBeEnabled();

  rerender(<WhiteboardPanel workspaceId="ws-2" />);
  expect(screen.queryByTestId('workspace-canvas')).not.toBeInTheDocument();
  expect(screen.getByTestId('create-markdown-card-button')).toBeDisabled();
  expect(canvasApi.saveCanvas).not.toHaveBeenCalled();
});
