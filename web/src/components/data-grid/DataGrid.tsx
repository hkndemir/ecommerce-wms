import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  flexRender, getCoreRowModel, useReactTable,
  type ColumnDef, type ColumnOrderState, type ColumnSizingState, type VisibilityState,
} from '@tanstack/react-table';
import {
  AlertTriangle, ArrowDown, ArrowUp, ChevronDown, ChevronLeft, ChevronRight,
  ChevronsLeft, ChevronsRight, ChevronUp, Columns3, Download, FilterX, Pin,
  RefreshCw, RotateCcw, Save, Search, Upload,
} from 'lucide-react';
import type {
  ColumnConfig, FilterState, FilterValue, GridConfig, GridQueryState,
  MenuButton, MenuContext, Row, Selection, SelectionPayload, SortState,
} from './types';
import { GridMenu } from './GridMenu';
import { renderCell } from './cells';
import { ColumnFilter } from './filters';
import { apiUrl, authHeaders, friendlyError, generateIdempotencyKey, hasActiveFilters, toRequest, useGridData } from './useGridData';
import { formatNumber } from './format';
import { defaultLayout, mergeLayout, reorderColumns, type Layout } from './layout';

const PAGE_SIZES = [10, 25, 50, 100];
const ROW_H = 30;
const CHK_W = 36;
const EXP_W = 32;

const alignCls = { left: 'text-left', right: 'text-right', center: 'text-center' } as const;

type Toast = { text: string; tone: 'ok' | 'err' } | null;
type DetailEntry = { status: 'loading' | 'ok' | 'err'; data?: unknown; error?: string };
const emptySel = (): Selection => ({ mode: 'ids', ids: new Set() });
const rowId = (r: Row) => Number(r.id);

/** Loads the user's persisted layout from the server before mounting the grid state. */
export function DataGrid({ config, roles = [], authToken }: { config: GridConfig; roles?: string[]; authToken?: string }) {
  const [initial, setInitial] = useState<Layout | null>(null);
  useEffect(() => {
    const ac = new AbortController();
    fetch(apiUrl(`${config.baseUrl}/layout`), { headers: authHeaders(authToken), signal: ac.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((saved) => { if (!ac.signal.aborted) setInitial(mergeLayout(saved, config)); })
      .catch(() => { if (!ac.signal.aborted) setInitial(defaultLayout(config)); });
    return () => ac.abort();
  }, [config, authToken]);
  if (!initial) return <div className="p-6 text-sm text-slate-500" role="status">Yükleniyor…</div>;
  return <DataGridInner config={config} roles={roles} authToken={authToken} initial={initial} />;
}

function DataGridInner({ config, roles, authToken, initial }: { config: GridConfig; roles: string[]; authToken?: string; initial: Layout }) {
  const [state, setState] = useState<GridQueryState>({
    page: 1,
    pageSize: initial.pageSize,
    sort: initial.sort,
    search: '',
    tab: config.tabs?.[0]?.key ?? 'all',
    filters: initial.filters,
  });
  const [colOrder, setColOrder] = useState<ColumnOrderState>(initial.order);
  const [colSizing, setColSizing] = useState<ColumnSizingState>(initial.widths);
  const [colVis, setColVis] = useState<VisibilityState>(Object.fromEntries(initial.hidden.map((id) => [id, false])));
  const [pinned, setPinned] = useState<string[]>(initial.pinned);
  const [panelOpen, setPanelOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [exp, setExp] = useState<{ bytes: number; ac: AbortController } | null>(null);
  const dragId = useRef<string | null>(null);
  const tbodyRef = useRef<HTMLTableSectionElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [viewportW, setViewportW] = useState(0);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const [searchText, setSearchText] = useState('');
  const { rows, setRows, loading, error, total, tabCounts, reload: rawReload } = useGridData(config, state, authToken);
  const [selection, setSelection] = useState<Selection>(emptySel);
  const [expanded, setExpanded] = useState<Record<number, DetailEntry>>({});
  const detailAcs = useRef<Map<number, AbortController>>(new Map());
  const hasDetail = !!config.detail;
  const fixedLeadW = CHK_W + (hasDetail ? EXP_W : 0);

  const collapseAllDetails = useCallback(() => {
    detailAcs.current.forEach((ac) => ac.abort());
    detailAcs.current.clear();
    setExpanded({});
  }, []);

  const reload = useCallback(() => {
    collapseAllDetails();
    rawReload();
  }, [collapseAllDetails, rawReload]);

  useEffect(() => () => {
    detailAcs.current.forEach((ac) => ac.abort());
    detailAcs.current.clear();
  }, []);

  // Track visible scroll-viewport width so expanded detail panels stay sticky and viewport-wide on horizontal scroll
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const sync = () => setViewportW(el.clientWidth);
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const loadDetail = useCallback((row: Row) => {
    const detailCfg = config.detail;
    if (!detailCfg) return;
    const id = rowId(row);
    detailAcs.current.get(id)?.abort();
    const ac = new AbortController();
    detailAcs.current.set(id, ac);
    setExpanded((cur) => ({ ...cur, [id]: { status: 'loading' } }));

    const promise = detailCfg.load
      ? detailCfg.load(row, { signal: ac.signal, authToken })
      : (async () => {
          const url = detailCfg.url?.(row);
          if (!url) throw new Error('Detay adresi tanımlı değil');
          const r = await fetch(apiUrl(url), { headers: authHeaders(authToken), signal: ac.signal });
          if (!r.ok) {
            let msg = `Sunucu hatası (${r.status})`;
            try { msg = (await r.json()).error ?? msg; } catch { /* ignore */ }
            throw new Error(msg);
          }
          return r.json();
        })();

    promise
      .then((data) => {
        if (ac.signal.aborted) return;
        detailAcs.current.delete(id);
        setExpanded((cur) => (cur[id] ? { ...cur, [id]: { status: 'ok', data } } : cur));
      })
      .catch((e) => {
        if (ac.signal.aborted) return;
        detailAcs.current.delete(id);
        setExpanded((cur) => (cur[id] ? { ...cur, [id]: { status: 'err', error: friendlyError(e) } } : cur));
      });
  }, [config.detail, authToken]);

  const toggleExpand = useCallback((row: Row) => {
    const id = rowId(row);
    if (expanded[id]) {
      detailAcs.current.get(id)?.abort();
      detailAcs.current.delete(id);
      setExpanded((cur) => {
        const next = { ...cur };
        delete next[id];
        return next;
      });
    } else {
      loadDetail(row);
    }
  }, [expanded, loadDetail]);
  const [toast, setToast] = useState<Toast>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ item: MenuButton; values?: unknown } | null>(null);
  const [mismatch, setMismatch] = useState<{ item: MenuButton; actual: number; key: string; sig: string; values?: unknown } | null>(null);
  const lastAnchor = useRef<{ idx: number; id: number } | null>(null);
  // Retains idempotency keys for unacknowledged bulk requests (network/5xx failures) so retries reuse the same key
  const retryKeys = useRef<Map<string, string>>(new Map());

  const showToast = (text: string, tone: 'ok' | 'err') => {
    setToast({ text, tone });
    window.setTimeout(() => setToast((t) => (t?.text === text ? null : t)), 6000);
  };

  // Clear selection when search, filters, or active tab changes; preserve across paging and sorting
  const selKey = JSON.stringify([state.search, state.filters, state.tab]);
  useEffect(() => { setSelection(emptySel()); lastAnchor.current = null; retryKeys.current.clear(); }, [selKey]);
  // Reset Shift-range anchor whenever the visible row order/page changes so stale indices never carry across pages
  const viewKey = JSON.stringify([state.page, state.pageSize, state.sort]);
  useEffect(() => { lastAnchor.current = null; }, [viewKey]);
  // Collapse all expanded detail rows and abort in-flight detail requests when query criteria or page change
  useEffect(() => { collapseAllDetails(); }, [selKey, viewKey, collapseAllDetails]);
  useEffect(() => { retryKeys.current.clear(); }, [selection]);

  const isSel = (id: number) => (selection.mode === 'ids' ? selection.ids.has(id) : !selection.excluded.has(id));
  const selCount = selection.mode === 'ids' ? selection.ids.size : Math.max(0, (total ?? 0) - selection.excluded.size);
  const setSelected = (ids: number[], on: boolean) => setSelection((cur) => {
    if (cur.mode === 'ids') { const n = new Set(cur.ids); ids.forEach((i) => (on ? n.add(i) : n.delete(i))); return { mode: 'ids', ids: n }; }
    const n = new Set(cur.excluded); ids.forEach((i) => (on ? n.delete(i) : n.add(i))); return { mode: 'all', excluded: n };
  });
  const clickRow = (idx: number, shift: boolean) => {
    const id = rowId(rows[idx]);
    const on = !isSel(id);
    const anchor = lastAnchor.current;
    const validAnchor = anchor != null && rows[anchor.idx] != null && rowId(rows[anchor.idx]) === anchor.id;
    if (shift && validAnchor) {
      const [a, b] = [Math.min(anchor.idx, idx), Math.max(anchor.idx, idx)];
      setSelected(rows.slice(a, b + 1).map(rowId), on);
    } else setSelected([id], on);
    lastAnchor.current = { idx, id };
  };
  const pageAllSelected = rows.length > 0 && rows.every((r) => isSel(rowId(r)));
  const pageSomeSelected = rows.some((r) => isSel(rowId(r)));

  const selectedIds = useMemo(
    () => (selection.mode === 'ids' ? [...selection.ids].sort((a, b) => a - b) : []),
    [selection],
  );
  const excludedIds = useMemo(
    () => (selection.mode === 'all' ? [...selection.excluded].sort((a, b) => a - b) : []),
    [selection],
  );
  const selectionPayload = (): SelectionPayload => selection.mode === 'ids'
    ? { mode: 'ids', ids: selectedIds }
    : { mode: 'allMatching', query: toRequest(state, false), excludedIds, expectedCount: selCount };

  const menuCtx: MenuContext = {
    count: selCount,
    mode: selection.mode === 'ids' ? 'ids' : 'all',
    rows: rows.filter((r) => isSel(rowId(r))),
    selectedIds,
    excludedIds,
    selection: selectionPayload(),
    query: state,
  };

  // Optimistic inline cell update with automatic rollback and toast notification on server failure
  const saveCell = async (row: Row, field: string, value: string) => {
    const old = row[field];
    const parsed = value === 'true' ? true : value === 'false' ? false : value;
    setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, [field]: parsed } : r)));
    try {
      const r = await fetch(apiUrl(`${config.baseUrl}/${row.id}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders(authToken) },
        body: JSON.stringify({ field, value }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `Sunucu hatası (${r.status})`);
    } catch (e) {
      setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, [field]: old } : r)));
      showToast(`Kaydedilemedi: ${friendlyError(e)}`, 'err');
    }
  };

  const execute = async (item: MenuButton, values?: unknown, explicitKey?: string, confirmCountChange = false) => {
    setBusy(true);
    let sig = '';
    try {
      if (item.run && !item.action) { await item.run({ ...menuCtx, values }); reload(); return; }
      const sel = selectionPayload();
      sig = JSON.stringify({ action: item.action, selection: sel, values: values ?? null });
      let key = explicitKey ?? retryKeys.current.get(sig);
      if (!key) {
        key = generateIdempotencyKey();
        retryKeys.current.set(sig, key);
      }
      const r = await fetch(apiUrl(`${config.baseUrl}/bulk/${item.action}`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(authToken) },
        body: JSON.stringify({
          selection: sel,
          idempotencyKey: key,
          confirmCountChange,
          ...(values !== undefined ? { values } : {}),
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.status === 409 && d.error === 'count-mismatch') { setMismatch({ item, actual: d.actual, key, sig, values }); return; }
      if (r.ok) {
        retryKeys.current.delete(sig);
        showToast(`${formatNumber(d.updated)} kayıt güncellendi${d.failed ? `, ${formatNumber(d.failed)} kayıt güncellenemedi` : ''}`, d.failed ? 'err' : 'ok');
        reload();
        return;
      }
      // Retain the idempotency key on all non-2xx errors (including 401/4xx after an uncertain attempt)
      // so subsequent retries never double-execute; keys are only released on 200 OK, 409 cancel, or selection change.
      throw new Error(d.error ?? `Sunucu hatası (${r.status})`);
    } catch (e) { showToast(friendlyError(e), 'err'); }
    finally { setBusy(false); }
  };

  const runItem = (item: MenuButton) => {
    if (busy) return;
    if (item.confirm || item.form) setPending({ item });
    else void execute(item);
  };

  // Global search triggers ~300 ms after typing stops and resets to page 1
  const firstSearch = useRef(true);
  useEffect(() => {
    if (firstSearch.current) { firstSearch.current = false; return; }
    const t = setTimeout(() => setState((s) => (s.search === searchText.trim() ? s : { ...s, search: searchText.trim(), page: 1 })), 300);
    return () => clearTimeout(t);
  }, [searchText]);

  const setFilter = (id: string, v: FilterValue | undefined) =>
    setState((s) => {
      const filters: FilterState = { ...s.filters };
      if (v) filters[id] = v; else delete filters[id];
      return { ...s, filters, page: 1 };
    });

  const toggleSort = (id: string, multi: boolean) =>
    setState((s) => {
      const cur = s.sort.find((x) => x.id === id);
      const next: SortState | undefined = !cur ? { id, dir: 'asc' } : cur.dir === 'asc' ? { id, dir: 'desc' } : undefined;
      let sort: SortState[];
      if (multi) sort = next ? (cur ? s.sort.map((x) => (x.id === id ? next : x)) : [...s.sort, next]) : s.sort.filter((x) => x.id !== id);
      else sort = next ? [next] : [];
      return { ...s, sort, page: 1 };
    });

  const canEditCell = (c: ColumnConfig) => {
    const perm = c.editPermission ?? config.editPermission;
    return !perm || roles.includes(perm);
  };

  const columns = useMemo<ColumnDef<Row>[]>(
    () => config.columns.map((c) => ({
      id: c.id,
      accessorFn: (r) => r[c.id],
      header: c.header,
      size: c.width ?? 120,
      minSize: c.minWidth ?? 60,
      meta: c,
      cell: (ctx) => renderCell(c, ctx.row.original, { save: saveCell, canEdit: canEditCell }),
    })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [config.columns, config.editPermission, roles.join(',')],
  );

  const table = useReactTable({
    data: rows,
    columns,
    getCoreRowModel: getCoreRowModel(),
    manualSorting: true,
    manualFiltering: true,
    manualPagination: true,
    enableColumnResizing: true,
    columnResizeMode: 'onChange',
    state: { columnOrder: colOrder, columnSizing: colSizing, columnVisibility: colVis, columnPinning: { left: pinned } },
    onColumnOrderChange: setColOrder,
    onColumnSizingChange: setColSizing,
    onColumnVisibilityChange: setColVis,
    onColumnPinningChange: (u) => setPinned((prev) => (typeof u === 'function' ? u({ left: prev, right: [] }) : u).left ?? []),
  });

  const headers = table.getHeaderGroups()[0].headers;
  const vcols = headers.map((h) => h.column);
  // Precompute sticky left offsets once per layout change instead of per rendered cell
  const leftMap = useMemo(() => {
    const m: Record<string, number> = {};
    for (const id of pinned) {
      const col = table.getColumn(id);
      if (col) m[id] = fixedLeadW + col.getStart('left');
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinned, colOrder, colSizing, colVis, fixedLeadW]);
  const leftOf = (id: string) => leftMap[id];

  const moveCol = (fromId: string, toId: string) => setColOrder((o) => reorderColumns(o, fromId, toId));
  const shiftCol = (id: string, d: -1 | 1) => setColOrder((o) => {
    const i = o.indexOf(id), j = i + d; if (j < 0 || j >= o.length) return o;
    const n = [...o]; [n[i], n[j]] = [n[j], n[i]]; return n;
  });
  const togglePin = (id: string) => setPinned((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const layoutNow = (): Layout => ({
    order: colOrder,
    widths: colSizing,
    hidden: Object.entries(colVis).filter(([, v]) => v === false).map(([k]) => k),
    pinned,
    sort: state.sort,
    filters: state.filters,
    pageSize: state.pageSize,
  });

  const saveLayout = async () => {
    const r = await fetch(apiUrl(`${config.baseUrl}/layout`), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders(authToken) },
      body: JSON.stringify(layoutNow()),
    });
    showToast(r.ok ? 'Düzen kaydedildi' : 'Düzen kaydedilemedi', r.ok ? 'ok' : 'err');
  };

  const resetLayout = async () => {
    const r = await fetch(apiUrl(`${config.baseUrl}/layout`), { method: 'DELETE', headers: authHeaders(authToken) });
    if (!r.ok) { showToast('Varsayılana dönülemedi', 'err'); return; }
    const d = defaultLayout(config);
    setColOrder(d.order); setColSizing(d.widths); setColVis(Object.fromEntries(d.hidden.map((id) => [id, false]))); setPinned(d.pinned);
    setSearchText(''); setState((s) => ({ ...s, sort: d.sort, filters: {}, search: '', pageSize: d.pageSize, page: 1 }));
    showToast('Varsayılan düzene dönüldü', 'ok');
  };

  // Streaming CSV export: keeps the UI interactive and supports cancellation
  const startExport = async (scope: 'selected' | 'filtered') => {
    setExportOpen(false);
    const ac = new AbortController();
    setExp({ bytes: 0, ac });
    const cols = vcols.map((c) => c.columnDef.meta as ColumnConfig).filter((c) => c.exportable !== false)
      .map((c) => ({ field: c.displayField ?? c.id, header: c.header }));
    try {
      const r = await fetch(apiUrl(`${config.baseUrl}/export`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(authToken) },
        signal: ac.signal,
        body: JSON.stringify({ scope, selection: scope === 'selected' ? selectionPayload() : undefined, query: toRequest(state), columns: cols }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `Sunucu hatası (${r.status})`);
      const reader = r.body!.getReader();
      const chunks: Uint8Array[] = []; let bytes = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); bytes += value.length; setExp({ bytes, ac });
      }
      const url = URL.createObjectURL(new Blob(chunks as BlobPart[], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a'); a.href = url; a.download = `${config.screenKey}.csv`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      showToast('CSV dışa aktarma tamamlandı', 'ok');
    } catch (e) {
      if ((e as Error).name === 'AbortError') showToast('Dışa aktarma iptal edildi', 'err');
      else showToast(`Dışa aktarma başarısız: ${friendlyError(e)}`, 'err');
    } finally { setExp(null); }
  };

  const totalPages = total == null ? null : Math.max(1, Math.ceil(total / state.pageSize));
  const from = total === 0 || rows.length === 0 ? 0 : (state.page - 1) * state.pageSize + 1;
  const to = total === 0 || rows.length === 0 ? 0 : (state.page - 1) * state.pageSize + rows.length;
  const goto = (p: number) => setState((s) => ({ ...s, page: Math.max(1, totalPages ? Math.min(totalPages, p) : p) }));
  const filtered = hasActiveFilters(state.filters) || !!state.search;
  const [pageInput, setPageInput] = useState('1');
  useEffect(() => setPageInput(String(state.page)), [state.page]);
  // If total shrinks (e.g. after a bulk action), clamp current page back into [1, totalPages]
  useEffect(() => {
    if (totalPages != null && state.page > totalPages) {
      setState((s) => (s.page > totalPages ? { ...s, page: totalPages } : s));
    }
  }, [totalPages, state.page]);

  const width = table.getTotalSize() + fixedLeadW;
  const itemLabel = config.itemLabel ?? 'kayıt';
  const totalColCount = vcols.length + (hasDetail ? 2 : 1);

  // WAI-ARIA grid keyboard navigation (Arrow keys, Home/End, Space to select/expand) with zero React re-renders
  const handleGridKeyDown = (e: React.KeyboardEvent<HTMLTableSectionElement>) => {
    const target = e.target as HTMLElement;
    const tag = target.tagName;
    if (tag === 'SELECT' || tag === 'TEXTAREA' || (tag === 'INPUT' && (target as HTMLInputElement).type !== 'checkbox')) return;
    const cell = target.closest('td[data-r][data-c]') as HTMLTableCellElement | null;
    if (!cell || !tbodyRef.current) return;

    const r = Number(cell.dataset.r);
    const c = Number(cell.dataset.c);
    const maxR = rows.length - 1;
    const maxC = totalColCount - 1;
    let nr = r;
    let nc = c;

    switch (e.key) {
      case 'ArrowDown': nr = Math.min(maxR, r + 1); break;
      case 'ArrowUp': nr = Math.max(0, r - 1); break;
      case 'ArrowRight': nc = Math.min(maxC, c + 1); break;
      case 'ArrowLeft': nc = Math.max(0, c - 1); break;
      case 'Home': nc = 0; if (e.ctrlKey || e.metaKey) nr = 0; break;
      case 'End': nc = maxC; if (e.ctrlKey || e.metaKey) nr = maxR; break;
      case ' ':
        if (target === cell) {
          e.preventDefault();
          if (cell.dataset.expand === 'true') toggleExpand(rows[r]);
          else clickRow(r, e.shiftKey);
        }
        return;
      case 'Enter':
        if (target === cell) {
          const inner = cell.querySelector<HTMLElement>('button,a,input,select');
          if (inner) { e.preventDefault(); inner.focus(); if (inner.tagName === 'BUTTON' || inner.tagName === 'A') inner.click(); }
        }
        return;
      default:
        return;
    }

    e.preventDefault();
    const next = tbodyRef.current.querySelector<HTMLTableCellElement>(`td[data-r="${nr}"][data-c="${nc}"]`);
    if (next) {
      cell.tabIndex = -1;
      next.tabIndex = 0;
      next.focus();
    }
  };

  return (
    <section
      style={{ fontFamily: 'var(--grid-font-family)' }}
      className="flex min-h-0 flex-1 flex-col rounded-(--grid-radius) border border-(--grid-border) bg-(--grid-surface) text-(length:--grid-font-size) text-(--grid-text)"
      aria-label={config.title}
    >
      {config.menu && (
        <div className="flex flex-wrap items-center gap-3 border-b border-(--grid-border-subtle) bg-(--grid-toolbar-bg) px-(--grid-toolbar-px) py-(--grid-toolbar-py)">
          <span className="text-xs font-semibold text-(--grid-text-secondary)" aria-live="polite" data-testid="sel-count">
            {selCount > 0 ? `${formatNumber(selCount)} ${itemLabel} seçildi` : 'Seçim yok'}
          </span>
          <GridMenu items={config.menu} ctx={menuCtx} busy={busy} roles={roles} onRun={runItem} />
          {busy && <span role="status" className="text-xs font-medium text-(--grid-text-muted)">İşlem yürütülüyor…</span>}
        </div>
      )}

      {/* Banner offering cross-page selection once the entire current page is selected */}
      {selection.mode === 'ids' && pageAllSelected && total != null && total > rows.length && (
        <div role="status" className="border-b border-(--grid-warn-border) bg-(--grid-warn-bg) px-(--grid-toolbar-px) py-1.5 text-xs">
          Bu sayfadaki {formatNumber(rows.length)} kayıt seçildi. Filtreye uyan {formatNumber(total)} kaydın tümü seçilsin mi?{' '}
          <button className="font-semibold text-(--grid-link) underline" onClick={() => setSelection({ mode: 'all', excluded: new Set() })}>Tümünü seç</button>
        </div>
      )}
      {selection.mode === 'all' && (
        <div role="status" className="border-b border-(--grid-warn-border) bg-(--grid-warn-bg) px-(--grid-toolbar-px) py-1.5 text-xs">
          Filtreye uyan {formatNumber(total ?? 0)} kaydın tümü seçili{selection.excluded.size > 0 && ` (${formatNumber(selection.excluded.size)} hariç)`}.{' '}
          <button className="font-semibold text-(--grid-link) underline" onClick={() => setSelection(emptySel())}>Seçimi temizle</button>
        </div>
      )}

      {/* Global search and status tabs */}
      <div className="flex flex-wrap items-center gap-3 border-b border-(--grid-border-subtle) bg-(--grid-toolbar-bg) px-(--grid-toolbar-px) py-(--grid-toolbar-py)">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1.5 h-3.5 w-3.5 text-(--grid-text-muted)" />
          <input
            type="search" aria-label="Genel arama" placeholder={config.searchPlaceholder ?? 'Ara…'}
            value={searchText} onChange={(e) => setSearchText(e.target.value)}
            className="h-7 w-64 rounded-(--grid-control-radius) border border-(--grid-border) bg-(--grid-surface) pl-7 pr-2 text-xs text-(--grid-text) outline-none focus:border-(--grid-accent)"
          />
        </div>
        {config.tabs && (
          <div role="tablist" className="flex items-center gap-1">
            {config.tabs.map((t) => (
              <button key={t.key} role="tab" aria-selected={state.tab === t.key}
                onClick={() => setState((s) => ({ ...s, tab: t.key, page: 1 }))}
                className={`rounded-full border px-3 py-0.5 text-xs font-medium ${state.tab === t.key ? 'border-(--grid-accent) bg-(--grid-accent) text-(--grid-accent-fg)' : 'border-(--grid-border) bg-(--grid-surface) text-(--grid-text-secondary) hover:bg-(--grid-control-hover)'}`}>
                {t.label}
                {tabCounts[t.key] != null && <span className="ml-1 opacity-80">{formatNumber(tabCounts[t.key])}</span>}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Scrollable data table */}
      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-auto" style={{ minHeight: ROW_H * 12 }}>
        {loading && <div className="sticky left-0 top-0 z-30 h-0.5 w-full animate-pulse bg-(--grid-accent)" aria-hidden />}
        <table role="grid" aria-rowcount={total ?? undefined} aria-colcount={totalColCount} aria-busy={loading} className="border-separate border-spacing-0" style={{ width, tableLayout: 'fixed' }}>
          <thead className="sticky top-0 z-20 bg-(--grid-header-bg)">
            <tr>
              <th scope="col" style={{ width: CHK_W, left: 0 }} className="dg-pin sticky top-0 z-30 box-border h-(--grid-header-height) border-b border-r border-(--grid-border-subtle) bg-(--grid-header-bg) px-(--grid-cell-px)">
                <input type="checkbox" aria-label="Bu sayfadaki tüm kayıtları seç" checked={pageAllSelected}
                  ref={(el) => { if (el) el.indeterminate = !pageAllSelected && pageSomeSelected; }}
                  onChange={(e) => setSelected(rows.map(rowId), e.target.checked)} />
              </th>
              {hasDetail && (
                <th scope="col" aria-label="Detay" style={{ width: EXP_W, left: CHK_W }}
                  className="dg-pin sticky top-0 z-30 box-border h-(--grid-header-height) border-b border-r border-(--grid-border-subtle) bg-(--grid-header-bg)" />
              )}
              {headers.map((h) => {
                const c = h.column.columnDef.meta as ColumnConfig;
                const sk = c.sortField ?? c.id;
                const sort = state.sort.find((x) => x.id === sk);
                const idx = state.sort.findIndex((x) => x.id === sk);
                const sortable = c.sortable !== false;
                const left = leftOf(c.id);
                const isDropTarget = dragOverId === c.id && dragId.current != null && dragId.current !== c.id;
                const dropEdge = isDropTarget && colOrder.indexOf(dragId.current!) < colOrder.indexOf(c.id)
                  ? 'border-r-2 border-r-(--grid-accent)'
                  : isDropTarget
                    ? 'border-l-2 border-l-(--grid-accent)'
                    : '';
                return (
                  <th key={h.id} scope="col" draggable
                    onDragStart={(e) => {
                      dragId.current = c.id;
                      e.dataTransfer?.setData('text/plain', c.id);
                      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
                    }}
                    onDragOver={(e) => { e.preventDefault(); if (dragId.current && dragId.current !== c.id) setDragOverId(c.id); }}
                    onDragLeave={() => { if (dragOverId === c.id) setDragOverId(null); }}
                    onDragEnd={() => { dragId.current = null; setDragOverId(null); }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const from = dragId.current ?? e.dataTransfer?.getData('text/plain');
                      if (from && from !== c.id) moveCol(from, c.id);
                      dragId.current = null;
                      setDragOverId(null);
                    }}
                    style={{ width: h.getSize(), left }}
                    aria-sort={sort ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                    className={`group/h sticky top-0 ${left != null ? 'z-30' : 'z-20'} box-border h-(--grid-header-height) border-b border-r border-(--grid-border-subtle) bg-(--grid-header-bg) px-(--grid-cell-px) py-1 text-xs font-semibold text-(--grid-text-secondary) ${alignCls[c.align ?? 'left']} ${dropEdge}`}>
                    {sortable ? (
                      <button type="button" title="Sırala (Shift ile çoklu) · başlığı sürükleyerek taşı" onClick={(e) => toggleSort(sk, e.shiftKey)}
                        className="flex w-full items-center gap-1 truncate">
                        <span className="truncate">{c.header}</span>
                        {sort && (sort.dir === 'asc' ? <ArrowUp className="h-3 w-3 shrink-0" /> : <ArrowDown className="h-3 w-3 shrink-0" />)}
                        {sort && state.sort.length > 1 && <sup className="text-[9px]">{idx + 1}</sup>}
                      </button>
                    ) : <span className="truncate">{c.header}</span>}
                    <div role="separator" aria-label={`${c.header} genişliği`} onMouseDown={h.getResizeHandler()} onTouchStart={h.getResizeHandler()}
                      onClick={(e) => e.stopPropagation()} draggable onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
                      className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize select-none hover:bg-(--grid-accent)/40" />
                  </th>
                );
              })}
            </tr>
            <tr>
              <th className="dg-pin sticky top-(--grid-header-height) z-30 border-b border-r border-(--grid-border-subtle) bg-(--grid-header-bg)" style={{ left: 0 }} />
              {hasDetail && (
                <th className="dg-pin sticky top-(--grid-header-height) z-30 border-b border-r border-(--grid-border-subtle) bg-(--grid-header-bg)" style={{ left: CHK_W }} />
              )}
              {vcols.map((col) => {
                const c = col.columnDef.meta as ColumnConfig;
                const left = leftOf(c.id);
                return (
                  <th key={c.id} style={{ left }} className={`sticky top-(--grid-header-height) ${left != null ? 'z-30' : 'z-20'} border-b border-r border-(--grid-border-subtle) px-1 py-1 font-normal ${state.filters[c.id] ? 'bg-(--grid-filter-active)' : 'bg-(--grid-header-bg)'}`}>
                    {c.filterable !== false && <ColumnFilter col={c} value={state.filters[c.id]} onChange={(v) => setFilter(c.id, v)} authToken={authToken} />}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody ref={tbodyRef} onKeyDown={handleGridKeyDown} className={loading && rows.length ? 'opacity-60 transition-opacity' : ''}>
            {!error && table.getRowModel().rows.map((r, i) => {
              const id = rowId(r.original);
              const rowLabel = String(r.original.orderNo ?? r.original.sku ?? r.original.id);
              const detailState = hasDetail ? expanded[id] : undefined;
              const isExpanded = !!detailState;
              const dataColOffset = hasDetail ? 2 : 1;
              return (
                <Fragment key={String(r.original.id ?? i)}>
                  <tr style={{ height: 'var(--grid-row-height)' }} aria-rowindex={from + i} aria-selected={isSel(id)}
                    onClick={(e) => { if (!(e.target as HTMLElement).closest('button,a,input,select,[data-no-select]')) clickRow(i, e.shiftKey); }}
                    className={`dg-row group cursor-default border-b border-(--grid-row-border) ${isSel(id) ? 'bg-(--grid-row-selected) hover:bg-(--grid-row-selected-hover)' : 'hover:bg-(--grid-row-hover)'}`}>
                    <td data-r={i} data-c={0} tabIndex={i === 0 ? 0 : -1}
                      className="dg-pin sticky z-10 border-b border-r border-(--grid-row-border) px-(--grid-cell-px) focus:outline-2 focus:-outline-offset-2 focus:outline-(--grid-focus-ring)" style={{ width: CHK_W, left: 0 }}>
                      <input type="checkbox" aria-label={`Satırı seç: ${rowLabel}`} checked={isSel(id)}
                        onClick={(e) => { e.stopPropagation(); clickRow(i, (e as unknown as MouseEvent).shiftKey); }} onChange={() => {}} />
                    </td>
                    {hasDetail && (
                      <td data-r={i} data-c={1} data-expand="true" tabIndex={-1}
                        className="dg-pin sticky z-10 border-b border-r border-(--grid-row-border) px-1 text-center focus:outline-2 focus:-outline-offset-2 focus:outline-(--grid-focus-ring)" style={{ width: EXP_W, left: CHK_W }}>
                        <button
                          type="button"
                          data-no-select
                          aria-expanded={isExpanded}
                          aria-label={`${isExpanded ? 'Detayı kapat' : 'Detayı aç'}: ${rowLabel}`}
                          onClick={(e) => { e.stopPropagation(); toggleExpand(r.original); }}
                          className="inline-flex h-5 w-5 items-center justify-center rounded-(--grid-control-radius) text-(--grid-text-muted) hover:bg-(--grid-control-hover) hover:text-(--grid-text)"
                        >
                          {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                        </button>
                      </td>
                    )}
                    {r.getVisibleCells().map((cell, ci) => {
                      const c = cell.column.columnDef.meta as ColumnConfig;
                      const emph = c.emphasis?.(r.original);
                      return (
                        <td key={cell.id} data-r={i} data-c={ci + dataColOffset} tabIndex={-1} style={{ width: cell.column.getSize(), left: leftOf(c.id) }}
                          className={`${leftOf(c.id) !== undefined ? 'dg-pin sticky z-10' : ''} overflow-hidden border-b border-(--grid-row-border) px-(--grid-cell-px) text-xs focus:outline-2 focus:-outline-offset-2 focus:outline-(--grid-focus-ring) ${alignCls[c.align ?? 'left']} ${emph === 'danger' ? 'font-semibold text-(--grid-danger-text)' : emph === 'warn' ? 'font-semibold text-(--grid-warn-text)' : ''}`}>
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      );
                    })}
                  </tr>
                  {isExpanded && config.detail && (
                    <tr data-testid={`detail-row-${id}`} className="bg-(--grid-surface-subtle)">
                      <td colSpan={totalColCount} className="border-b border-(--grid-border-subtle) p-0">
                        <div
                          className="sticky left-0 box-border px-4 py-3 text-xs text-(--grid-text)"
                          style={{ width: viewportW > 0 ? viewportW : '100%' }}
                        >
                          {detailState.status === 'loading' && (
                            <div role="status" className="flex items-center gap-2 text-(--grid-text-muted)">
                              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                              Detay yükleniyor…
                            </div>
                          )}
                          {detailState.status === 'err' && (
                            <div role="alert" className="flex items-center gap-3 text-(--grid-danger-text)">
                              <AlertTriangle className="h-4 w-4 shrink-0" />
                              <span>{detailState.error}</span>
                              <button
                                type="button"
                                onClick={() => loadDetail(r.original)}
                                className="rounded-(--grid-control-radius) border border-(--grid-danger-border) bg-(--grid-danger-bg) px-2.5 py-0.5 text-xs font-medium hover:opacity-90"
                              >
                                Tekrar dene
                              </button>
                            </div>
                          )}
                          {detailState.status === 'ok' && (
                            config.detail.isEmpty?.(detailState.data) ? (
                              <div role="status" className="text-(--grid-text-muted)">
                                {config.detail.emptyText ?? 'Detay kaydı yok.'}
                              </div>
                            ) : (
                              config.detail.render({ row: r.original, data: detailState.data })
                            )
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {loading && rows.length === 0 && Array.from({ length: 12 }).map((_, i) => (
              <tr key={`sk${i}`} style={{ height: ROW_H }}>
                <td />
                {hasDetail && <td />}
                {vcols.map((c) => <td key={c.id} className="px-2"><div className="h-2.5 animate-pulse rounded bg-slate-200" /></td>)}
              </tr>
            ))}
          </tbody>
        </table>

        {!loading && !error && rows.length === 0 && (
          <div className="sticky left-0 flex flex-col items-center gap-2 py-16 text-sm text-(--grid-text-muted)" role="status">
            {filtered ? <>Filtreye uyan kayıt yok.<button className="rounded-(--grid-control-radius) border border-(--grid-border) px-3 py-1 text-xs hover:bg-(--grid-control-hover)" onClick={() => { setSearchText(''); setState((s) => ({ ...s, search: '', filters: {}, page: 1 })); }}>Filtreleri temizle</button></> : 'Kayıt yok.'}
          </div>
        )}
        {error && (
          <div className="sticky left-0 flex flex-col items-center gap-2 py-16 text-sm text-(--grid-danger-text)" role="alert">
            <AlertTriangle className="h-5 w-5" /> {error}
            <button className="rounded-(--grid-control-radius) border border-(--grid-danger-border) bg-(--grid-danger-bg) px-3 py-1 text-xs hover:opacity-90" onClick={reload}>Tekrar dene</button>
          </div>
        )}
      </div>

      {/* Footer toolbar: actions, layout persistence, and pagination */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-(--grid-border-subtle) bg-(--grid-toolbar-bg) px-(--grid-toolbar-px) py-1.5 text-xs">
        <div className="flex items-center gap-2">
          <span aria-live="polite" className="tabular-nums text-(--grid-text-secondary)">
            {total == null ? '…' : `${formatNumber(from)}–${formatNumber(to)} / ${formatNumber(total)} kayıt`}
          </span>
          <button type="button" title="Yenile" aria-label="Yenile" onClick={reload} className="rounded-(--grid-control-radius) border border-(--grid-border) bg-(--grid-surface) p-1 hover:bg-(--grid-control-hover)">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button type="button" title="Filtreleri temizle" aria-label="Filtreleri temizle" disabled={!filtered}
            onClick={() => { setSearchText(''); setState((s) => ({ ...s, search: '', filters: {}, page: 1 })); }}
            className="rounded-(--grid-control-radius) border border-(--grid-border) bg-(--grid-surface) p-1 hover:bg-(--grid-control-hover) disabled:opacity-40">
            <FilterX className="h-3.5 w-3.5" />
          </button>
          <span className="mx-1 h-4 w-px bg-(--grid-border)" aria-hidden />
          <button type="button" title="Dışa aktar (CSV)" aria-label="Dışa aktar" disabled={!!exp} onClick={() => setExportOpen(true)} className="rounded-(--grid-control-radius) border border-(--grid-border) bg-(--grid-surface) p-1 hover:bg-(--grid-control-hover) disabled:opacity-40"><Download className="h-3.5 w-3.5" /></button>
          <button type="button" title="Veri yükle" aria-label="Veri yükle" onClick={() => (config.onUpload ? config.onUpload() : setUploadOpen(true))} className="rounded-(--grid-control-radius) border border-(--grid-border) bg-(--grid-surface) p-1 hover:bg-(--grid-control-hover)"><Upload className="h-3.5 w-3.5" /></button>
          <div className="relative">
            <button type="button" title="Kolonlar" aria-label="Kolonlar" aria-expanded={panelOpen} onClick={() => setPanelOpen((o) => !o)} className="rounded-(--grid-control-radius) border border-(--grid-border) bg-(--grid-surface) p-1 hover:bg-(--grid-control-hover)"><Columns3 className="h-3.5 w-3.5" /></button>
            {panelOpen && (
              <div role="dialog" aria-label="Kolonlar" className="absolute bottom-8 left-0 z-40 max-h-96 w-72 overflow-auto rounded-(--grid-radius) border border-(--grid-border) bg-(--grid-surface) p-2 shadow-lg">
                <div className="mb-1 flex items-center justify-between font-semibold text-(--grid-text-secondary)">Kolonlar <button className="text-(--grid-text-muted)" onClick={() => setPanelOpen(false)} aria-label="Kapat">✕</button></div>
                {colOrder.map((id) => {
                  const c = config.columns.find((x) => x.id === id); if (!c) return null;
                  const col = table.getColumn(id)!;
                  return (
                    <div key={id} className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-(--grid-control-hover)">
                      <label className="flex min-w-0 flex-1 items-center gap-1.5">
                        <input type="checkbox" checked={col.getIsVisible()} disabled={c.hideable === false} onChange={(e) => col.toggleVisibility(e.target.checked)} />
                        <span className="truncate">{c.header}</span>
                      </label>
                      <button type="button" aria-label={`${c.header} kolonunu sabitle`} aria-pressed={pinned.includes(id)} title="Sola sabitle" onClick={() => togglePin(id)}
                        className={`rounded p-0.5 ${pinned.includes(id) ? 'bg-(--grid-accent) text-(--grid-accent-fg)' : 'text-(--grid-text-muted) hover:bg-(--grid-control-hover)'}`}><Pin className="h-3 w-3" /></button>
                      <button type="button" aria-label={`${c.header} yukarı`} onClick={() => shiftCol(id, -1)} className="rounded p-0.5 text-(--grid-text-muted) hover:bg-(--grid-control-hover)"><ChevronUp className="h-3 w-3" /></button>
                      <button type="button" aria-label={`${c.header} aşağı`} onClick={() => shiftCol(id, 1)} className="rounded p-0.5 text-(--grid-text-muted) hover:bg-(--grid-control-hover)"><ChevronDown className="h-3 w-3" /></button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <button type="button" title="Düzeni kaydet" aria-label="Düzeni kaydet" onClick={saveLayout} className="rounded-(--grid-control-radius) border border-(--grid-border) bg-(--grid-surface) p-1 hover:bg-(--grid-control-hover)"><Save className="h-3.5 w-3.5" /></button>
          <button type="button" title="Varsayılana dön" aria-label="Varsayılana dön" onClick={resetLayout} className="rounded-(--grid-control-radius) border border-(--grid-border) bg-(--grid-surface) p-1 hover:bg-(--grid-control-hover)"><RotateCcw className="h-3.5 w-3.5" /></button>
          {exp && (
            <span role="status" className="ml-2 flex items-center gap-2 text-(--grid-text-secondary)">
              CSV hazırlanıyor… {(exp.bytes / 1024 / 1024).toFixed(1)} MB
              <button className="rounded-(--grid-control-radius) border border-(--grid-danger-border) bg-(--grid-danger-bg) px-2 py-0.5 text-(--grid-danger-text) hover:opacity-90" onClick={() => exp.ac.abort()}>İptal</button>
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1 text-(--grid-text-secondary)">Sayfa başına
            <select className="h-6 rounded-(--grid-control-radius) border border-(--grid-border) bg-(--grid-surface)" value={state.pageSize}
              onChange={(e) => setState((s) => ({ ...s, pageSize: Number(e.target.value), page: 1 }))}>
              {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <nav aria-label="Sayfalama" className="flex items-center gap-1">
            <PgBtn label="İlk sayfa" disabled={state.page <= 1} onClick={() => goto(1)}><ChevronsLeft className="h-3.5 w-3.5" /></PgBtn>
            <PgBtn label="Önceki sayfa" disabled={state.page <= 1} onClick={() => goto(state.page - 1)}><ChevronLeft className="h-3.5 w-3.5" /></PgBtn>
            <input aria-label="Sayfa numarası" className="h-6 w-12 rounded-(--grid-control-radius) border border-(--grid-border) bg-(--grid-surface) text-center tabular-nums"
              value={pageInput} onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ''))}
              onKeyDown={(e) => { if (e.key === 'Enter' && pageInput) goto(Number(pageInput)); }}
              onBlur={() => setPageInput(String(state.page))} />
            <span className="tabular-nums text-(--grid-text-secondary)">/ {totalPages == null ? '…' : formatNumber(totalPages)}</span>
            <PgBtn label="Sonraki sayfa" disabled={totalPages != null ? state.page >= totalPages : rows.length < state.pageSize} onClick={() => goto(state.page + 1)}><ChevronRight className="h-3.5 w-3.5" /></PgBtn>
            <PgBtn label="Son sayfa" disabled={totalPages == null || state.page >= totalPages} onClick={() => totalPages && goto(totalPages)}><ChevronsRight className="h-3.5 w-3.5" /></PgBtn>
          </nav>
        </div>
      </div>

      {toast && (
        <div role="status" aria-live="polite" className={`fixed bottom-6 right-6 z-50 max-w-sm rounded-(--grid-radius) border px-4 py-2 text-sm shadow-lg ${toast.tone === 'ok' ? 'border-(--grid-success-border) bg-(--grid-success-bg) text-(--grid-success-text)' : 'border-(--grid-danger-border) bg-(--grid-danger-bg) text-(--grid-danger-text)'}`}>
          {toast.text}
        </div>
      )}

      {exportOpen && (
        <Modal title="CSV dışa aktar" onClose={() => setExportOpen(false)}>
          <p className="mb-3 text-xs text-slate-600">Görünen kolonlar, ekrandaki sıra ve sıralama ile aktarılır.</p>
          <div className="flex flex-col gap-2">
            <button disabled={selCount === 0} onClick={() => startExport('selected')} className="rounded border border-slate-300 px-3 py-2 text-left text-xs hover:bg-slate-100 disabled:opacity-40">
              Seçili kayıtlar ({formatNumber(selCount)})
            </button>
            <button onClick={() => startExport('filtered')} className="rounded border border-slate-300 px-3 py-2 text-left text-xs hover:bg-slate-100">
              Filtreye uyan tüm kayıtlar ({total == null ? '…' : formatNumber(total)})
            </button>
          </div>
        </Modal>
      )}

      {uploadOpen && (
        <Modal title="Veri yükle" onClose={() => setUploadOpen(false)}>
          <p className="text-xs text-slate-600">
            Veri içe aktarma akışı bu bileşenin kapsamı dışındadır. <code>config.onUpload</code> callback&apos;i ile dışarıdan kendi yükleme pencerenizi bağlayabilirsiniz.
          </p>
          <div className="mt-4 flex justify-end">
            <button autoFocus className="rounded bg-(--grid-accent) px-3 py-1 text-xs font-semibold text-white" onClick={() => setUploadOpen(false)}>Kapat</button>
          </div>
        </Modal>
      )}

      {pending && (
        <Modal title={pending.item.confirm?.title ?? pending.item.label} onClose={() => setPending(null)}>
          {pending.item.form ? pending.item.form({
            ctx: menuCtx,
            submit: (values) => { const it = pending.item; setPending(null); void execute(it, values); },
            cancel: () => setPending(null),
          }) : (
            <>
              <p className="text-sm text-slate-700">{pending.item.confirm!.message(selCount)}</p>
              <div className="mt-4 flex justify-end gap-2">
                <button className="rounded border border-slate-300 px-3 py-1 text-xs hover:bg-slate-100" onClick={() => setPending(null)}>Vazgeç</button>
                <button autoFocus className="rounded bg-(--grid-accent) px-3 py-1 text-xs font-semibold text-white" onClick={() => { const it = pending.item; setPending(null); void execute(it); }}>Onayla</button>
              </div>
            </>
          )}
        </Modal>
      )}

      {mismatch && (
        <Modal title="Kayıt sayısı değişti" onClose={() => { retryKeys.current.delete(mismatch.sig); setMismatch(null); setBusy(false); }}>
          <p className="text-sm text-slate-700">Seçtiğinizde {formatNumber(selCount)} olan kayıt sayısı şimdi {formatNumber(mismatch.actual)}. Yine de devam edilsin mi?</p>
          <div className="mt-4 flex justify-end gap-2">
            <button className="rounded border border-slate-300 px-3 py-1 text-xs hover:bg-slate-100" onClick={() => { retryKeys.current.delete(mismatch.sig); setMismatch(null); reload(); }}>Vazgeç</button>
            <button autoFocus className="rounded bg-(--grid-accent) px-3 py-1 text-xs font-semibold text-white"
              onClick={() => { const m = mismatch; setMismatch(null); void execute(m.item, m.values, m.key, true); }}>Devam et</button>
          </div>
        </Modal>
      )}
    </section>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="w-104 rounded-lg bg-white p-5 shadow-xl" onMouseDown={(e) => e.stopPropagation()}>
        <h3 className="mb-2 text-sm font-bold">{title}</h3>
        {children}
      </div>
    </div>
  );
}

function PgBtn({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" title={label} aria-label={label} disabled={disabled} onClick={onClick}
      className="rounded-(--grid-control-radius) border border-(--grid-border) bg-(--grid-surface) p-1 hover:bg-(--grid-control-hover) disabled:opacity-40">{children}</button>
  );
}
