import { getCurrentWindow } from '@tauri-apps/api/window';
import { AppWindow, ArrowUpRight, Folder, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

import { toAppApiError } from '@/features/api/tauri-client';
import { cn } from '@/lib/cn';
import { userMessageForError } from '@/lib/errors';

import { loadSearchData, openResult, searchResults, type SearchData, type SearchResult } from './results';

export function MenuSearch() {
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
      if (current === generation.current) setError('无法加载工作区');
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
      setError('无法关闭搜索窗口');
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

  const warning = error || (data?.partial ? '部分软件未能加载' : '');
  return (
    <main className="flex h-screen flex-col overflow-hidden border bg-popover" onKeyDown={handleKeyDown}>
      <div className="flex items-center gap-3 border-b px-4 py-3">
        <Search className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        <input
          ref={input}
          autoFocus
          role="combobox"
          aria-label="搜索工作区和软件"
          aria-controls="results"
          aria-expanded={true}
          aria-activedescendant={results[index] ? `result-${index}` : undefined}
          className="min-w-0 flex-1 outline-none placeholder:text-muted-foreground"
          placeholder="搜索工作区和软件"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setIndex(0);
          }}
        />
        <button
          aria-label="关闭搜索"
          onClick={() => void dismiss()}
          className="rounded border px-1.5 text-xs text-muted-foreground hover:bg-muted"
        >
          esc
        </button>
      </div>
      {warning && (
        <div role="alert" className="flex justify-between gap-2 px-4 pt-2 text-sm text-destructive">
          {warning}
          <button disabled={busy} onClick={() => void refresh()} className="shrink-0 text-primary">
            重新加载
          </button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {!results.length && !warning && (
          <p role="status" className="py-10 text-center text-sm text-muted-foreground">
            {!data ? '正在加载…' : data.workspaces.length ? '没有匹配的工作区或软件' : '在主窗口创建工作区后即可搜索'}
          </p>
        )}
        <div id="results" role="listbox" aria-label="搜索结果">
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
                className={cn(
                  'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm',
                  i === index ? 'bg-accent text-accent-foreground' : 'hover:bg-muted',
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1 truncate font-medium">{result.title}</span>
                {result.app && <span className="max-w-32 truncate text-xs text-muted-foreground">{result.workspace.name}</span>}
                <span className="shrink-0 text-xs text-muted-foreground">{result.actionLabel}</span>
              </button>
            );
          })}
        </div>
      </div>
      <footer className="flex items-center justify-between border-t bg-secondary px-4 py-2.5 text-xs">
        <span className="text-muted-foreground">{busy ? '正在打开…' : '↑ ↓ 选择　↵ 打开'}</span>
        <button disabled={busy} onClick={() => void open()} className="flex items-center gap-1 text-primary hover:underline">
          打开主窗口和白板 <ArrowUpRight className="size-3.5" aria-hidden />
        </button>
      </footer>
    </main>
  );
}
