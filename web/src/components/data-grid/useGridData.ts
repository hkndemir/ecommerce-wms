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

/**
 * Generates an RFC 4122 v4 UUID for idempotency keys.
 * Falls back to crypto.getRandomValues (available on plain HTTP IPs where crypto.randomUUID is unavailable)
 * and finally Math.random if Web Crypto is completely absent.
 */
export function generateIdempotencyKey(): string {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof c?.getRandomValues === 'function') {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Translates raw browser network errors (e.g. "Failed to fetch") into a clear Turkish user-facing message. */
export function friendlyError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (err instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(msg)) {
    return 'Sunucuya bağlanılamadı. Bağlantınızı kontrol edip tekrar deneyin.';
  }
  return msg || 'Beklenmeyen bir hata oluştu.';
}

export function authHeaders(authToken?: string): Record<string, string> {
  return authToken ? { Authorization: `Bearer ${authToken}` } : {};
}

async function post<T>(url: string, body: unknown, signal: AbortSignal, authToken?: string): Promise<T> {
  const r = await fetch(API + url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(authToken) },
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

export function useGridData(config: GridConfig, state: GridQueryState, authToken?: string) {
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
    post<{ rows: Row[] }>(`${config.baseUrl}/query`, toRequest(stateRef.current), ac.signal, authToken)
      .then((d) => { if (!ac.signal.aborted) { setRows(d.rows); setLoading(false); } })
      .catch((e) => { if (!ac.signal.aborted) { setRows([]); setError(friendlyError(e)); setLoading(false); } });
    return () => ac.abort();
  }, [config.baseUrl, rowsKey, reloadTick, authToken]);

  // Total count runs in parallel so rows render immediately without waiting for COUNT(*)
  useEffect(() => {
    const ac = new AbortController();
    setTotal(null);
    post<{ total: number }>(`${config.baseUrl}/count`, toRequest(stateRef.current, false), ac.signal, authToken)
      .then((d) => { if (!ac.signal.aborted) setTotal(d.total); })
      .catch(() => { /* row request surfaces connectivity errors */ });
    return () => ac.abort();
  }, [config.baseUrl, filterKey, reloadTick, authToken]);

  // Tab counts apply search and column filters while excluding the active tab predicate
  const tabKey = useMemo(() => JSON.stringify({ ...toRequest(state, false), tab: undefined }), [state]);
  useEffect(() => {
    if (!config.tabs?.length) return;
    const ac = new AbortController();
    post<Record<string, number>>(`${config.baseUrl}/tab-counts`, { ...toRequest(stateRef.current, false), tab: undefined }, ac.signal, authToken)
      .then((d) => { if (!ac.signal.aborted) setTabCounts(d); })
      .catch(() => {});
    return () => ac.abort();
  }, [config.baseUrl, config.tabs, tabKey, reloadTick, authToken]);

  const reload = useCallback(() => setReloadTick((t) => t + 1), []);
  return { rows, setRows, loading, error, total, tabCounts, reload };
}

export function hasActiveFilters(f: FilterState) { return Object.keys(f).length > 0; }
