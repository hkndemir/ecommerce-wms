import type { ColumnConfig, FilterState, GridConfig, SortState } from './types';

/** Per-user and per-screen grid layout persisted on the server. */
export interface Layout {
  order: string[];
  widths: Record<string, number>;
  hidden: string[];
  pinned: string[];            // Left-pinned column IDs in display order
  sort: SortState[];
  filters: FilterState;
  pageSize: number;
}

export function defaultLayout(config: GridConfig): Layout {
  return {
    order: config.columns.map((c) => c.id),
    widths: {},
    hidden: config.columns.filter((c) => c.defaultVisible === false).map((c) => c.id),
    pinned: [],
    sort: config.defaultSort ?? [],
    filters: {},
    pageSize: config.defaultPageSize ?? 50,
  };
}

/**
 * Reconciles a saved layout with the current column configuration:
 *  - removed columns are silently ignored,
 *  - newly added columns are appended to the end without breaking the saved layout.
 */
export function mergeLayout(saved: Partial<Layout> | null, config: GridConfig): Layout {
  const def = defaultLayout(config);
  if (!saved) return def;
  const ids = new Set(config.columns.map((c) => c.id));
  const known = (saved.order ?? []).filter((id) => ids.has(id));
  const added = config.columns.filter((c) => !known.includes(c.id));
  const byId = new Map<string, ColumnConfig>(config.columns.map((c) => [c.id, c]));
  const filters: FilterState = {};
  for (const [k, v] of Object.entries(saved.filters ?? {})) if (ids.has(k)) filters[k] = v;
  const size = saved.pageSize;
  return {
    order: [...known, ...added.map((c) => c.id)],
    widths: Object.fromEntries(Object.entries(saved.widths ?? {}).filter(([k]) => ids.has(k))),
    hidden: [
      ...(saved.hidden ?? []).filter((id) => ids.has(id) && byId.get(id)?.hideable !== false),
      ...added.filter((c) => c.defaultVisible === false).map((c) => c.id),
    ],
    pinned: (saved.pinned ?? []).filter((id) => ids.has(id)),
    sort: (saved.sort ?? []).filter((s) => config.columns.some((c) => (c.sortField ?? c.id) === s.id)),
    filters,
    pageSize: size && [10, 25, 50, 100].includes(size) ? size : def.pageSize,
  };
}

/**
 * Moves column `fromId` to the target slot of `toId` (arrayMove semantics):
 * dragging rightward places `fromId` after `toId` (including the last slot);
 * dragging leftward places `fromId` before `toId` (including the first slot).
 */
export function reorderColumns(order: string[], fromId: string, toId: string): string[] {
  if (fromId === toId) return order;
  const fromIdx = order.indexOf(fromId);
  const toIdx = order.indexOf(toId);
  if (fromIdx < 0 || toIdx < 0) return order;
  const next = [...order];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}
