import { getCurrentWindow } from '@tauri-apps/api/window';
import { AppWindow, ArrowUpRight, Folder, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

import { useTranslation } from '@/lib/i18n';
import { toAppApiError } from '@/features/api/tauri-client';
import { userMessageForError } from '@/lib/errors';

import { loadSearchData, openResult, searchResults, type SearchData, type SearchResult } from './results';

export function MenuSearch() {
  const t = useTranslation();
  useEffect(() => {
    document.title = t('搜索工作区和软件');
  }, [t]);

  const input = useRef<HTMLInputElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const generation = useRef(0);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [data, setData] = useState<SearchData>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const results = useMemo(() => data ? searchResults(data, query) : [], [data, query]);

  async function refresh() {
    // An earlier load or launch can finish after the user reopens the window.
    const current = ++generation.current;
    input.current?.focus();
    setIndex(0);
    setBusy(false);
    setError('');
    setData(undefined);
    try {
      const loaded = await loadSearchData();
      if (current === generation.current) setData(loaded);
    } catch {
      if (current === generation.current) setError(t('无法加载工作区'));
    }
  }

  useEffect(() => {
    function reopen() {
      setQuery('');
      void refresh();
    }
    void refresh();
    window.addEventListener('focus', reopen);
    return () => {
      generation.current++;
      window.removeEventListener('focus', reopen);
    };
  }, []);

  useEffect(() => {
    selected.current?.scrollIntoView?.({ block: 'nearest' });
  }, [index, results]);

  async function dismiss() {
    try {
      await getCurrentWindow().hide();
    } catch {
      setError(t('无法关闭搜索窗口'));
    }
  }

  async function open(result?: SearchResult) {
    if (busy) return;
    const current = generation.current;
    setBusy(true);
    setError('');
    try {
      await openResult(result);
      if (current === generation.current) await dismiss();
    } catch (err) {
      if (current === generation.current) {
        setError(userMessageForError(toAppApiError(err)));
        input.current?.focus();
      }
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      void dismiss();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      setIndex((value) => Math.max(0, Math.min(results.length - 1, value + delta)));
      input.current?.focus();
    } else if (event.key === 'Enter' && event.target === input.current && results[index]) {
      event.preventDefault();
      if (!event.repeat) void open(results[index]);
    }
  }

  const warning = error || (data?.partial ? t('部分软件未能加载') : '');
  return (
    <main className="menu-search glass flex flex-col overflow-hidden" onKeyDown={handleKeyDown}>
      <div className="mx-3.5 flex h-9 shrink-0 items-center gap-2 rounded-lg bg-card px-3 ring-1 ring-input focus-within:ring-2 focus-within:ring-ring">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <input
          ref={input}
          autoFocus
          role="combobox"
          aria-label={t('搜索工作区和软件')}
          aria-controls="results"
          aria-expanded={true}
          aria-activedescendant={results[index] ? `result-${index}` : undefined}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          placeholder={t('搜索工作区和软件')}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setIndex(0);
          }}
        />
      </div>
      {/* Keep Tab from the focused input on Close, even with the title above it. */}
      <header className="order-first flex shrink-0 items-center justify-between pt-2.5 pr-3 pb-2 pl-4">
        <h1 className="text-base font-semibold">{t('切换工作现场')}</h1>
        <button
          aria-label={t('关闭搜索')}
          title={t('关闭搜索 (Esc)')}
          onClick={() => void dismiss()}
          className="grid size-6 place-items-center rounded-full hover:bg-(--soft)"
        >
          <X className="size-4" aria-hidden />
        </button>
      </header>
      {warning && (
        <div role="alert" className="flex shrink-0 justify-between gap-2 px-4 pt-2 text-sm text-destructive">
          {warning}
          <button disabled={busy} onClick={() => void refresh()} className="shrink-0 text-primary">
            {t('重新加载')}
          </button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {!results.length && !warning && (
          <p role="status" className="py-10 text-center text-sm text-muted-foreground">
            {!data ? t('正在加载…') : data.workspaces.length ? t('没有匹配的工作区或软件') : t('在主窗口创建工作区后即可搜索')}
          </p>
        )}
        <div id="results" role="listbox" aria-label={t('搜索结果')}>
          {results.map((result, i) => {
            const Icon = result.app ? AppWindow : Folder;
            return (
              <button
                key={result.app?.id ?? result.workspace.id}
                id={`result-${i}`}
                ref={i === index ? selected : undefined}
                tabIndex={-1}
                role="option"
                aria-selected={i === index}
                disabled={busy}
                onClick={() => {
                  setIndex(i);
                  void open(result);
                }}
                className="group flex h-[38px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm hover:bg-(--soft) aria-selected:bg-primary aria-selected:text-primary-foreground"
              >
                <Icon className="size-[18px] shrink-0" strokeWidth={1.75} aria-hidden />
                <span className="min-w-0 flex-1 truncate font-medium">{result.title}</span>
                {result.app && (
                  <span className="max-w-32 truncate text-xs text-muted-foreground group-aria-selected:text-inherit">
                    {result.workspace.name}
                  </span>
                )}
                <span className="shrink-0 text-[13px] text-muted-foreground group-aria-selected:text-inherit">
                  {t(result.actionLabel)}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <footer className="flex h-9 shrink-0 items-center justify-between border-t px-4 text-xs">
        <span className="text-muted-foreground">{busy ? t('正在打开…') : t('↑ ↓ 选择　↵ 打开')}</span>
        <button disabled={busy} onClick={() => void open()} className="flex items-center gap-1 text-primary hover:underline">
          {t('打开主窗口')} <ArrowUpRight className="size-3.5" aria-hidden />
        </button>
      </footer>
    </main>
  );
}
