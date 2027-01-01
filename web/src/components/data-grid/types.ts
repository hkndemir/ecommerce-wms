import type { ReactNode } from 'react';

export type ColType = 'text' | 'number' | 'date' | 'datetime' | 'list' | 'bool' | 'lookup';

export interface Option { value: string; label: string }
export type Tone = 'gray' | 'blue' | 'green' | 'amber' | 'red' | 'purple';

export type Row = Record<string, unknown>;

/** Built-in cell renderers. Use `custom` to mount any external React component in a cell. */
export type CellSpec =
  | { kind: 'text' }
  | { kind: 'number' }
  | { kind: 'date' }
  | { kind: 'datetime' }
  | { kind: 'link'; href?: (row: Row) => string | undefined; onClick?: (row: Row) => void; bold?: boolean }
  | { kind: 'badge'; tones?: Record<string, Tone> }
  | { kind: 'progress'; labelField?: string }
  | { kind: 'twoLine'; subField?: string; subValue?: (row: Row) => string | undefined; subTones?: Record<string, Tone>; onClick?: (row: Row) => void }
  | { kind: 'bool' }
  | { kind: 'checkbox' }                                  // Editable inline; persisted to server
  | { kind: 'dropdown'; options: Option[] }               // Editable inline; persisted to server
  | { kind: 'button'; label: string; onClick: (row: Row) => void }
  | { kind: 'icon'; icon: ReactNode; label: string; onClick?: (row: Row) => void }
  | { kind: 'custom'; render: (ctx: { row: Row; value: unknown }) => ReactNode };

export interface ColumnConfig {
  id: string;                    // API field name (filter key)
  displayField?: string;         // Field displayed in the cell (defaults to id)
  sortField?: string;            // Field sent for sorting (defaults to id)
  header: string;
  type: ColType;
  cell?: CellSpec;               // Defaults to a renderer inferred from type
  width?: number;
  minWidth?: number;
  align?: 'left' | 'right' | 'center';
  sortable?: boolean;            // Default true
  filterable?: boolean;          // Default true
  hideable?: boolean;            // Default true
  exportable?: boolean;          // Default true
  defaultVisible?: boolean;      // Default true
  options?: Option[];            // Choices for list columns
  lookup?: { url: string };      // Remote search endpoint for lookup columns: GET url?q=...
  editPermission?: string;       // Role required for inline cell editing (checkbox/dropdown)
  emphasis?: (row: Row) => 'danger' | 'warn' | undefined; // Conditional cell emphasis
}

// ---- Top toolbar menu ----
export type SelectionRule = 'none' | 'one' | 'atLeastOne';

export interface ServerQueryPayload {
  page?: number;
  pageSize?: number;
  sort?: { field: string; dir: 'asc' | 'desc' }[];
  search?: string;
  tab?: string;
  filters: ({ field: string } & FilterValue)[];
}

export type SelectionPayload =
  | { mode: 'ids'; ids: number[] }
  | { mode: 'allMatching'; query: ServerQueryPayload; excludedIds: number[]; expectedCount: number };

export interface MenuContext {
  count: number;
  mode: 'ids' | 'all';
  rows: Row[];                 // Selected rows on the currently visible page
  selectedIds: number[];       // All selected IDs across all pages (when mode === 'ids')
  excludedIds: number[];       // All excluded IDs across all pages (when mode === 'all')
  selection: SelectionPayload; // Canonical server-ready selection (IDs or filter query + excludedIds)
  query: GridQueryState;       // Active search, tab, filters, sort, and paging state
}

export interface MenuButton {
  type?: 'button';
  id: string;
  label: string;
  icon?: ReactNode;
  style?: 'primary' | 'secondary' | 'danger';
  permission?: string;                       // Hidden if role is missing (also enforced on server)
  selection?: SelectionRule;                 // Default 'atLeastOne'
  isEnabled?: (ctx: MenuContext) => boolean; // Custom enabled predicate
  confirm?: { title: string; message: (count: number) => string };
  form?: (api: { ctx: MenuContext; submit: (values: unknown) => void; cancel: () => void }) => ReactNode;
  action?: string;                           // Server bulk action key: POST {baseUrl}/bulk/{action}
  run?: (ctx: MenuContext & { values?: unknown }) => Promise<void> | void; // Custom client handler
}
export interface MenuSubmenu { type: 'submenu'; id: string; label: string; icon?: ReactNode; items: MenuItem[] }
export interface MenuSeparator { type: 'separator' }
export type MenuItem = MenuButton | MenuSubmenu | MenuSeparator;

export type Selection = { mode: 'ids'; ids: Set<number> } | { mode: 'all'; excluded: Set<number> };

export interface TabConfig { key: string; label: string }

/** Optional per-row expandable detail panel configuration. Omit to hide row expansion on a screen. */
export interface RowDetailConfig<T = unknown> {
  /** Endpoint returning the row's detail payload (called only when expanded; canceled on collapse). */
  url?: (row: Row) => string;
  /** Optional custom async loader (receives AbortSignal and current authToken); overrides `url` if provided. */
  load?: (row: Row, ctx: { signal: AbortSignal; authToken?: string }) => Promise<T>;
  /** React component rendering the loaded detail content below the row. */
  render: (ctx: { row: Row; data: T }) => ReactNode;
  /** Predicate returning true when the loaded detail has no items to show. */
  isEmpty?: (data: T) => boolean;
  /** Message displayed when `isEmpty` is true (defaults to 'Detay kaydı yok.'). */
  emptyText?: string;
}

export interface GridConfig {
  screenKey: string;
  title?: string;
  itemLabel?: string;            // Singular item label for selection counter (default 'kayıt')
  baseUrl: string;               // e.g. '/api/grids/orders'
  columns: ColumnConfig[];
  tabs?: TabConfig[];
  menu?: MenuItem[];
  editPermission?: string;       // Default role required for inline cell editing on this screen
  detail?: RowDetailConfig;      // Optional master-detail row expansion
  onUpload?: () => void;         // External hook for footer 'Veri yükle' button; opens built-in modal if omitted
  searchPlaceholder?: string;
  defaultSort?: { id: string; dir: 'asc' | 'desc' }[];
  defaultPageSize?: 10 | 25 | 50 | 100;
}

// ---- Query state (mirrors server contract) ----
export interface FilterValue {
  op: string;
  value?: string;
  value2?: string;
  values?: string[];
}
export type FilterState = Record<string, FilterValue>;
export interface SortState { id: string; dir: 'asc' | 'desc' }

export interface GridQueryState {
  page: number;
  pageSize: number;
  sort: SortState[];
  search: string;
  tab: string;
  filters: FilterState;
}
