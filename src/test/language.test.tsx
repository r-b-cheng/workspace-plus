import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SettingsDialog } from '@/features/settings/components/settings-dialog';
import { workspaceAppStatusLabel } from '@/features/windows/window-status';
import { catalogs, currentLanguage, setLanguage, translate } from '@/lib/i18n';

describe('interface language', () => {
  afterEach(() => {
    act(() => setLanguage('zh-CN'));
    localStorage.removeItem('workspace-plus.language');
  });

  it('applies and persists the language without resetting the shortcut draft', async () => {
    const user = userEvent.setup();
    const saveShortcut = vi.fn();
    render(<SettingsDialog open onOpenChange={vi.fn()} onSubmit={saveShortcut} />);
    const shortcut = screen.getByTestId('settings-shortcut-input');
    await user.clear(shortcut);
    await user.type(shortcut, 'Alt+KeyK');
    await user.selectOptions(screen.getByLabelText('界面语言'), 'English');
    expect(screen.getByLabelText('Interface language')).toHaveValue('en');
    expect(screen.getByRole('heading')).toHaveTextContent('General settings');
    expect(shortcut).toHaveValue('Alt+KeyK');
    expect(saveShortcut).not.toHaveBeenCalled();
    expect(localStorage.getItem('workspace-plus.language')).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    expect(workspaceAppStatusLabel('notStarted')).toBe('Not running');
    expect(translate('确定删除「{value}」吗？', '$& 研究')).toBe('Delete “$& 研究”?');
  });

  it('synchronizes an existing search window and ignores unknown preferences', () => {
    localStorage.setItem('workspace-plus.language', 'ja');
    window.dispatchEvent(new StorageEvent('storage', { key: 'workspace-plus.language' }));
    expect(translate('关闭搜索')).toBe('検索を閉じる');
    localStorage.setItem('workspace-plus.language', 'constructor');
    window.dispatchEvent(new Event('focus'));
    expect(currentLanguage()).toBe('zh-CN');
  });

  it('has matching messages and interpolation slots in every catalog', () => {
    for (const catalog of Object.values(catalogs)) {
      expect(Object.keys(catalog).sort()).toEqual(Object.keys(catalogs.en).sort());
      for (const [source, target] of Object.entries(catalog)) {
        expect(target.trim()).not.toBe('');
        expect(target.match(/\{value\}/g)).toEqual(source.match(/\{value\}/g));
      }
    }
  });
});
