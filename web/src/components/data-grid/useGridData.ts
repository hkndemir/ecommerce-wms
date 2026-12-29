import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FilterState, GridConfig, GridQueryState, Row } from './types';

const API = import.meta.env.VITE_API_URL ?? 'http://localhost:5050';

/** Converts UI query state into the server request payload. */
export function toRequest(s: GridQueryState, withPaging = true) {
  const filters = Object.entries(s.filters).map(([field, f]) => ({ field, ...f }));
  return {
    ...(withPaging ? { page: s.page, pageSize: s.pageSize, sort: s.sort.map((x) => ({ field: x.id, dir: x.dir })) } : {}),
    search: s.search || undefined,
    tab: s.tab === 'all' ? undefined : s.tab,
    filters,
  };
}

async function post<T>(url: string, body: unknown, signal: AbortSignal): Promise<T> {
  const r = await fetch(API + url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!r.ok) {
    let msg = `Sunucu hatası (${r.status})`;
    try { msg = (await r.json()).error ?? msg; } catch { /* ignore parse errors */ }
    throw new Error(msg);
  }
  return r.json();
}

export const apiUrl = (p: string) => API + p;

export function useGridData(config: GridConfig, state: GridQueryState) {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [tabCounts, setTabCounts] = useState<Record<string, number>>({});
  const [reloadTick, setReloadTick] = useState(0);

  // Filter key excludes paging and sorting so counts only re-run when criteria change
  const filterKey = useMemo(() => JSON.stringify(toRequest(state, false)), [state]);
  const rowsKey = useMemo(() => JSON.stringify(toRequest(state)), [state]);
  const stateRef = useRef(state);
  stateRef.current = state;

  // Row query: cancels in-flight request on change so stale responses never overwrite current data
  useEffect(() => {
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    post<{ rows: Row[] }>(`${config.baseUrl}/query`, toRequest(stateRef.current), ac.signal)
      .then((d) => { if (!ac.signal.aborted) { setRows(d.rows); setLoading(false); } })
      .catch((e) => { if (!ac.signal.aborted) { setError(e.message); setLoading(false); } });
    return () => ac.abort();
  }, [config.baseUrl, rowsKey, reloadTick]);

  // Total count runs in parallel so rows render immediately without waiting for COUNT(*)
  useEffect(() => {
    const ac = new AbortController();
    setTotal(null);
    post<{ total: number }>(`${config.baseUrl}/count`, toRequest(stateRef.current, false), ac.signal)
      .then((d) => { if (!ac.signal.aborted) setTotal(d.total); })
      .catch(() => { /* row request surfaces connectivity errors */ });
    return () => ac.abort();
  }, [config.baseUrl, filterKey, reloadTick]);

  // Tab counts apply search and column filters while excluding the active tab predicate
  const tabKey = useMemo(() => JSON.stringify({ ...toRequest(state, false), tab: undefined }), [state]);
  useEffect(() => {
    if (!config.tabs?.length) return;
    const ac = new AbortController();
    post<Record<string, number>>(`${config.baseUrl}/tab-counts`, { ...toRequest(stateRef.current, false), tab: undefined }, ac.signal)
      .then((d) => { if (!ac.signal.aborted) setTabCounts(d); })
      .catch(() => {});
    return () => ac.abort();
  }, [config.baseUrl, config.tabs, tabKey, reloadTick]);

  const reload = useCallback(() => setReloadTick((t) => t + 1), []);
  return { rows, setRows, loading, error, total, tabCounts, reload };
}

export function hasActiveFilters(f: FilterState) { return Object.keys(f).length > 0; }
