# Data-Grid Developer Usage Guide

> **Türkçe kılavuz:** [USAGE_GUIDE.tr.md](USAGE_GUIDE.tr.md)

This guide explains step by step how any developer can adopt, extend, and configure the reusable **Data-Grid** component (`web/src/components/data-grid/DataGrid.tsx`) and its server engine (`backend/Wms.Api/Grid/`) purely through declarative configuration — without modifying the grid source code. It covers creating new screens end to end, PostgreSQL indexing, JWT authentication & roles, column/cell configuration, inline editing, bulk actions (including forms & idempotency), layout persistence, streaming CSV export, HTTP API contracts, keyboard shortcuts, and theming.

---

## Table of Contents

1. [Overview & Prerequisites](#1-overview--prerequisites)
2. [Quick Start: Adding a New Screen End-to-End](#2-quick-start-adding-a-new-screen-end-to-end)
3. [Authentication (JWT), Roles & Security Model](#3-authentication-jwt-roles--security-model)
4. [Backend Configuration Reference](#4-backend-configuration-reference)
5. [Frontend Configuration Reference](#5-frontend-configuration-reference)
6. [Built-in Cell Renderers, Inline Editing & Custom React Components](#6-built-in-cell-renderers-inline-editing--custom-react-components)
7. [Filtering, Searching & Sorting Rules](#7-filtering-searching--sorting-rules)
8. [Top Toolbar Menu, Selection & Bulk Actions](#8-top-toolbar-menu-selection--bulk-actions)
9. [Column Management, Persisted Layouts & Streaming CSV Export](#9-column-management-persisted-layouts--streaming-csv-export)
10. [HTTP API Contract & Examples](#10-http-api-contract--examples)
11. [Keyboard Navigation & Accessibility](#11-keyboard-navigation--accessibility)
12. [Footer Upload Hook & Theming](#12-footer-upload-hook--theming)
13. [Row Expansion & Detail Panels (`GridConfig.detail`)](#13-row-expansion--detail-panels-gridconfigdetail)
14. [Troubleshooting & Common Pitfalls](#14-troubleshooting--common-pitfalls)

---

## 1. Overview & Prerequisites

The Data-Grid architecture is **100% configuration-driven**. Adding a new list screen never requires editing `DataGrid.tsx` or the shared query engine:

| Layer | What You Define | What You Get Out of the Box |
|---|---|---|
| **PostgreSQL** | Your table + recommended B-tree / `pg_trgm` indexes | `tr_icu` Turkish collation, `tr_lower()` for accurate `İ/i` and `I/ı` search, `grid_user_configs` and `grid_idempotency` tables |
| **Backend (.NET 10)** | A `GridDefinition` + shared `Map(...)` calls | Server-side paging, deep pagination (`REPEATABLE READ` + flip-sort), multi-column sort, typed filters, parallel tab counts, JWT role checks, idempotent bulk actions, streaming CSV |
| **Frontend (React 19)** | A `GridConfig` object + `<DataGrid />` | 14 built-in cell renderers + `custom` React components, inline editing with optimistic rollback, cross-page *"Select all matching"*, drag-and-drop column management, WAI-ARIA keyboard navigation |

### Configuration & Environment Variables

- **Backend database connection (`backend/Wms.Api/appsettings.json` or env):**
  - `ConnectionStrings:DefaultConnection` (or env var `ConnectionStrings__DefaultConnection`)
- **JWT signing key:**
  - `Auth:SigningKey` (at least **32 characters**). Outside `Development`, `Auth:SigningKey` is **mandatory**—the API refuses to start without it. A built-in fallback key is allowed only in `Development`.
- **Frontend API base URL (`web/.env` or build arg):**
  - `VITE_API_URL` — defaults to `http://localhost:5050`. Set to an empty string (`""`) when serving behind a same-origin reverse proxy (e.g., Docker/Nginx).

---

## 2. Quick Start: Adding a New Screen End-to-End

Example scenario: adding a new **Shipments** (`shipments`) list screen.

### Step 1: Database Table & Indexes

Ensure the core schema (`db/001_orders_schema.sql`) has been applied once. It installs:
- `pg_trgm` extension
- `tr_icu` Turkish ICU collation (`locale = 'tr-TR'`)
- `tr_lower(text)` immutable function (maps `I -> ı`, `İ -> i` before `lower()`)
- `grid_user_configs` (persisted per-user layouts) and `grid_idempotency` (bulk action deduplication)

Create your table and align indexes with the query engine's exact sort/search patterns:

```sql
CREATE TABLE IF NOT EXISTS shipments (
  id           bigint PRIMARY KEY,
  tracking_no  text          NOT NULL,
  carrier      text          NOT NULL,
  status       text          NOT NULL,
  weight_kg    numeric(10,2) NOT NULL,
  is_urgent    boolean       NOT NULL DEFAULT false,
  created_at   timestamptz   NOT NULL DEFAULT now()
);

-- 1) Default sort index: matches GridQueryBuilder's "DESC NULLS LAST, id DESC"
CREATE INDEX ix_shipments_created_at
  ON shipments (created_at DESC NULLS LAST, id DESC);

-- 2) Composite index for status tabs + default sort
CREATE INDEX ix_shipments_status
  ON shipments (status, created_at DESC NULLS LAST, id DESC);

-- 3) Optional Turkish text sort index (for frequently sorted text columns)
CREATE INDEX ix_shipments_tracking_sort
  ON shipments (tracking_no COLLATE tr_icu ASC NULLS LAST, id DESC);

-- 4) Trigram GIN index for global search and "contains" filters (for Searchable: true columns)
CREATE INDEX ix_shipments_tracking_trgm
  ON shipments USING gin (tr_lower(tracking_no) gin_trgm_ops);

ANALYZE shipments;
```

> **Performance tip:** `GridQueryBuilder` always appends `NULLS LAST` and a deterministic `id DESC` tie-breaker. Defining indexes with `(col DESC NULLS LAST, id DESC)` lets PostgreSQL satisfy page queries via an Index Scan without sorting 1M+ rows.

### Step 2: Backend Grid Definition & Route Registration

Create `backend/Wms.Api/Grid/ShipmentGrid.cs` (see `OrderGrid.cs` and `ProductGrid.cs` for full references):

```csharp
using Npgsql;

namespace Wms.Api.Grid;

public static class ShipmentGrid
{
    public sealed record CellPatch(string Field, string Value);

    public static readonly GridDefinition Definition = new(
        Key: "shipments",
        Table: "shipments",
        IdColumn: "id",
        Columns:
        [
            new("id", "id", ColType.Number, Filterable: false),
            new("trackingNo", "tracking_no", ColType.Text, Searchable: true),
            new("carrier", "carrier", ColType.List),
            new("status", "status", ColType.List),
            new("weightKg", "weight_kg", ColType.Number),
            new("isUrgent", "is_urgent", ColType.Bool),
            new("createdAt", "created_at", ColType.Date),
        ],
        Tabs:
        [
            new("all", "TRUE"),
            new("ready", "status = 'Hazır'"),
            new("inTransit", "status = 'Yolda'"),
            new("delivered", "status = 'Teslim edildi'"),
        ],
        ReadRole: "wms.viewer",
        ExportRole: "wms.viewer");

    public static void MapShipmentGrid(this IEndpointRouteBuilder app, NpgsqlDataSource ds)
    {
        var g = app.MapGroup("/api/grids/shipments").WithTags("Shipments Grid");

        // 1) Shared read, layout persistence, and streaming CSV export endpoints
        GridEndpoints.Map(g, Definition, ds);         // POST /query, /count, /tab-counts
        LayoutAndExport.Map(g, Definition, ds);       // GET/PUT/DELETE /layout, POST /export

        // 2) Server-side bulk actions
        BulkEndpoints.Map(g, Definition, ds,
        [
            new BulkAction(
                Key: "dispatch",
                Role: "wms.operator",
                EligibleSql: "status = 'Hazır'",
                SetSql: "status = 'Yolda'"),
            new BulkAction(
                Key: "cancel",
                Role: "wms.manager",
                EligibleSql: "status NOT IN ('Teslim edildi', 'İptal')",
                SetSql: "status = 'İptal'"),
        ]);

        // 3) Optional: inline single-cell PATCH endpoint (for checkbox / dropdown cells)
        g.MapPatch("/{id:long}", async (long id, CellPatch p, HttpContext http, CancellationToken ct) =>
        {
            if (GridAuth.RequireRole(http, "wms.operator") is { } authErr) return authErr;
            if (p.Field != "isUrgent" || p.Value is not ("true" or "false"))
                return Results.BadRequest(new { error = "Bu alan düzenlenemez veya değer geçersiz" });

            await using var cmd = ds.CreateCommand("UPDATE shipments SET is_urgent = @v WHERE id = @id");
            cmd.Parameters.AddWithValue("v", p.Value == "true");
            cmd.Parameters.AddWithValue("id", id);
            return await cmd.ExecuteNonQueryAsync(ct) == 1
                ? Results.Ok()
                : Results.NotFound(new { error = "Kayıt bulunamadı" });
        });
    }
}
```

Register it in `backend/Wms.Api/Program.cs`:

```csharp
app.MapOrderGrid(gridDs);
app.MapProductGrid(gridDs);
app.MapShipmentGrid(gridDs); // <-- new screen
```

### Step 3: Frontend Screen Configuration

Create `web/src/screens/ShipmentsScreen.tsx`:

```tsx
import { Truck, XCircle } from 'lucide-react';
import { DataGrid } from '../components/data-grid/DataGrid';
import type { GridConfig, Tone } from '../components/data-grid/types';

const statusTones: Record<string, Tone> = {
  'Hazır': 'amber',
  'Yolda': 'blue',
  'Teslim edildi': 'green',
  'İptal': 'gray',
};
const opt = (...v: string[]) => v.map((x) => ({ value: x, label: x }));

export const shipmentsConfig: GridConfig = {
  screenKey: 'shipments',
  title: 'Sevkiyatlar',
  itemLabel: 'sevkiyat',
  baseUrl: '/api/grids/shipments',
  searchPlaceholder: 'Takip no ara…',
  defaultPageSize: 50,
  defaultSort: [{ id: 'createdAt', dir: 'desc' }],
  tabs: [
    { key: 'all', label: 'Tümü' },
    { key: 'ready', label: 'Hazır' },
    { key: 'inTransit', label: 'Yolda' },
    { key: 'delivered', label: 'Teslim edildi' },
  ],
  menu: [
    {
      id: 'dispatch',
      label: 'Sevk Et',
      style: 'primary',
      icon: <Truck className="h-3 w-3" />,
      permission: 'wms.operator',
      selection: 'atLeastOne',
      action: 'dispatch',
      confirm: {
        title: 'Sevk onayı',
        message: (n) => `${n} sevkiyat yola çıkarılacak. Yalnızca "Hazır" durumundakiler güncellenir.`,
      },
    },
    {
      id: 'cancel',
      label: 'İptal Et',
      style: 'danger',
      icon: <XCircle className="h-3 w-3" />,
      permission: 'wms.manager',
      action: 'cancel',
      confirm: {
        title: 'Sevkiyat iptali',
        message: (n) => `${n} sevkiyat iptal edilecek.`,
      },
    },
  ],
  columns: [
    { id: 'trackingNo', header: 'Takip no', type: 'text', width: 160, hideable: false },
    { id: 'carrier', header: 'Kargo', type: 'list', width: 130, options: opt('Yurtiçi Kargo', 'Aras Kargo', 'HepsiJet') },
    { id: 'status', header: 'Durum', type: 'list', width: 120, options: opt(...Object.keys(statusTones)), cell: { kind: 'badge', tones: statusTones } },
    { id: 'weightKg', header: 'Ağırlık (kg)', type: 'number', width: 110, align: 'right' },
    { id: 'isUrgent', header: 'Acil', type: 'bool', width: 70, align: 'center', cell: { kind: 'checkbox' } },
    { id: 'createdAt', header: 'Oluşturma', type: 'datetime', width: 140 },
  ],
};

export function ShipmentsScreen({ authToken, roles = [] }: { authToken?: string; roles?: string[] }) {
  return <DataGrid config={shipmentsConfig} authToken={authToken} roles={roles} />;
}
```

### Step 4: Mounting in Your App Shell

`<DataGrid />` fills its parent flex column (`flex min-h-0 flex-1 flex-col`). When switching authenticated users, pass **`key={session.user}`** so the grid cleanly reloads the new user's persisted layout and clears any prior selection:

```tsx
<div className="flex h-screen flex-col p-5">
  <ShipmentsScreen key={session.user} authToken={session.token} roles={session.roles} />
</div>
```

> **Important:** Every returned row must include a unique numeric **`id`** field (include `id` in `GridDefinition.Columns`). Row selection, `PATCH /{id}`, `excludedIds`, and deep pagination all rely on `row.id`.

---

## 3. Authentication (JWT), Roles & Security Model

All grid endpoints are protected by **server-signed HMAC-SHA256 (HS256) JWT Bearer tokens** (`backend/Wms.Api/Grid/GridAuth.cs`).

- Requests must include `Authorization: Bearer <token>`.
- Client-controlled headers such as `X-Roles` or `X-User` are **strictly ignored**.
- Missing, malformed, or expired tokens return **`401 Unauthorized`**; authenticated users lacking the required role receive **`403 Forbidden`**.
- Saved layouts (`/layout`) are scoped by the verified JWT `sub` claim + `screenKey`.

### Built-in Demo Accounts (`POST /api/auth/login`)

| Username | Password | Display Name | Roles | Permissions Summary |
|---|---|---|---|---|
| `manager` | `manager123` | Yönetici | `wms.viewer`, `wms.operator`, `wms.manager` | Full access (including cancel, price updates, etc.) |
| `operator` | `operator123` | Operatör | `wms.viewer`, `wms.operator` | Read, CSV export, inline editing, operational bulk actions |
| `viewer` | `viewer123` | İzleyici | `wms.viewer` | Read-only browsing, layout save/reset, CSV export |
| `guest` | `guest123` | Yetkisiz | `[]` | Denied on all grid endpoints (`403`) |
| `layout-a` / `layout-b` | `layout123` | Test Kullanıcı A/B | `wms.viewer` | Multi-user layout isolation testing |

### UI vs. Server Authorization

1. **Frontend (`roles` prop + `MenuButton.permission`):** Hides toolbar buttons the user cannot run (UX convenience only).
2. **Backend (`ReadRole`, `ExportRole`, `BulkAction.Role`, `GridAuth.RequireRole`):** The real security boundary. Every API call validates roles from the signed JWT.

### Integrating Your Own Identity Provider

To use your production auth system (Keycloak, Auth0, Entra ID, corporate OAuth2/JWT):
- Configure a strong `Auth:SigningKey` (>= 32 chars) via environment variables or secret manager, **or**
- Adapt `GridAuth.AuthenticateRequest` to construct `GridPrincipal(userId, roles)` from your existing ASP.NET Core `HttpContext.User` / `ClaimsPrincipal`.

---

## 4. Backend Configuration Reference

### `GridDefinition` (`backend/Wms.Api/Grid/GridModels.cs`)

| Property | Type | Required | Default | Description |
|---|---|---|---|---|
| `Key` | `string` | Yes | — | Unique screen key (used for `grid_user_configs.screen_key`, `grid_idempotency` prefix, and CSV filename). Must match frontend `screenKey`. |
| `Table` | `string` | Yes | — | Static PostgreSQL table name. |
| `IdColumn` | `string` | Yes | — | Primary key column (typically `"id"`, `bigint`). |
| `Columns` | `IReadOnlyList<GridColumn>` | Yes | — | Server-side allowlist. Client sort, filter, and export fields are resolved exclusively from this list. |
| `Tabs` | `IReadOnlyList<GridTab>` | Yes | — | Tab definitions (`new GridTab("key", "SQL predicate")`). If your screen has no tabs, pass `[new("all", "TRUE")]`. |
| `TabColumn` | `string?` | No | `null` | Optional metadata field. |
| `ReadRole` | `string` | No | `"wms.viewer"` | Required role for `/query`, `/count`, `/tab-counts`, `/layout`, and lookup endpoints. |
| `ExportRole` | `string` | No | `"wms.viewer"` | Required role for `POST /export`. |

### `GridColumn`

| Property | Type | Default | Description |
|---|---|---|---|
| `Field` | `string` | — | API JSON property name (`camelCase`). Referenced by frontend `ColumnConfig.id`, `displayField`, and `sortField`. |
| `Sql` | `string` | — | Static SQL column identifier (`snake_case`). Never interpolated from user input. |
| `Type` | `ColType` | — | `Text`, `Number`, `Date`, `List`, `Bool`, `Lookup`. Controls valid filter operators and Turkish collation. |
| `Sortable` | `bool` | `true` | If `false`, sort requests referencing this field return HTTP `400`. |
| `Filterable` | `bool` | `true` | If `false`, filter requests referencing this field return HTTP `400`. |
| `Searchable` | `bool` | `false` | Columns with `true` are included in global search (`tr_lower(col) LIKE tr_lower(@p)` joined by `OR`). |
| `Exportable` | `bool` | `true` | If `false`, export requests referencing this field return HTTP `400`. |

### `GridTab`

```csharp
Tabs:
[
    new("all", "TRUE"),
    new("pending", "status IN ('Bekliyor','Tahsis edildi')"),
    new("shipped", "status = 'Sevk edildi'"),
]
```
- `Key == "all"` applies no extra tab filter.
- `POST /tab-counts` computes counts for all tabs in a single SQL query (`count(*) FILTER (WHERE ...)`) while keeping the active search and column filters and excluding the currently selected tab predicate.

---

## 5. Frontend Configuration Reference

### `<DataGrid />` Props

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| `config` | `GridConfig` | Yes | — | Declarative screen definition (columns, tabs, menu, endpoints). |
| `authToken` | `string` | Recommended | `undefined` | Server-issued JWT Bearer token sent on every API request. |
| `roles` | `string[]` | No | `[]` | Current user's roles, matched against `MenuButton.permission` to show/hide toolbar actions. |

### `GridConfig`

| Property | Type | Required | Default | Description |
|---|---|---|---|---|
| `screenKey` | `string` | Yes | — | Unique screen key (also used as downloaded CSV filename `{screenKey}.csv`). |
| `baseUrl` | `string` | Yes | — | Backend route prefix (e.g. `'/api/grids/orders'`). |
| `columns` | `ColumnConfig[]` | Yes | — | Column definitions (also defines default column order). |
| `title` | `string` | No | `undefined` | Accessible label for the `<section aria-label={title}>` region. |
| `itemLabel` | `string` | No | `'kayıt'` | Singular item name for the selection counter (e.g. `'sipariş'` -> `"12 sipariş seçildi"`). |
| `tabs` | `TabConfig[]` | No | `undefined` | Status/category tabs (`[{ key: 'all', label: 'Tümü' }, ...]`). First tab is active initially. |
| `menu` | `MenuItem[]` | No | `undefined` | Top toolbar buttons, submenus, and separators. Omitting `menu` hides the action bar. |
| `searchPlaceholder` | `string` | No | `'Ara…'` | Placeholder for the global search input. |
| `defaultSort` | `{ id: string; dir: 'asc' \| 'desc' }[]` | No | `[]` | Default sort on initial load and after layout reset (`id` must match `sortField ?? column.id`). |
| `defaultPageSize` | `10 \| 25 \| 50 \| 100` | No | `50` | Initial page size. |
| `onUpload` | `() => void` | No | `undefined` | Callback for the footer **Veri yükle** button. Opens a built-in informational modal if omitted. |

### `ColumnConfig`

| Property | Type | Default | Description |
|---|---|---|---|
| `id` | `string` | — | Unique column key and **filter** field name sent to the server (`FilterSpec.Field`). |
| `header` | `string` | — | Column header label and CSV export column header. |
| `type` | `'text' \| 'number' \| 'date' \| 'datetime' \| 'list' \| 'bool' \| 'lookup'` | — | Selects both the filter popover UI and the default cell renderer. |
| `displayField` | `string` | `id` | Row property displayed in the cell and requested during CSV export. |
| `sortField` | `string` | `id` | Field name sent to the server when sorting this column. |
| `cell` | `CellSpec` | Inferred from `type` | Built-in cell renderer, inline editor, or custom React renderer. |
| `width` | `number` | `120` | Default width in pixels. |
| `minWidth` | `number` | `60` | Minimum width during column resizing. |
| `align` | `'left' \| 'right' \| 'center'` | `'left'` | Header and cell text alignment. |
| `sortable` | `boolean` | `true` | Set `false` to disable sorting on this column. |
| `filterable` | `boolean` | `true` | Set `false` to hide the filter input under this column header. |
| `hideable` | `boolean` | `true` | Set `false` to prevent hiding in the Columns panel (also enforced on layout load). |
| `exportable` | `boolean` | `true` | Set `false` to omit this column from CSV exports. |
| `defaultVisible` | `boolean` | `true` | Set `false` to hide the column in the default layout (users can enable it via the Columns panel). |
| `options` | `{ value: string; label: string }[]` | `undefined` | Multi-select options for `type: 'list'` filters. |
| `lookup` | `{ url: string }` | `undefined` | Remote search endpoint for `type: 'lookup'` filters (`GET {url}?q=...`). |
| `emphasis` | `(row: Row) => 'danger' \| 'warn' \| undefined` | `undefined` | Conditional red (`danger`) or amber (`warn`) bold text emphasis. |

### Decoupling Filter, Display, and Sort (`displayField`, `sortField`, `lookup`)

When filtering by a foreign-key ID while displaying and sorting by a human-readable name:

1. **Backend:** Add both columns to `GridDefinition.Columns` and expose a lookup endpoint returning `[{ "id": 42, "name": "İstanbul Lojistik" }, ...]`:
   ```csharp
   new("customerId", "customer_id", ColType.Lookup, Sortable: false),
   new("customerName", "customer_name", ColType.Text, Searchable: true),
   ```

2. **Frontend:**
   ```tsx
   {
     id: 'customerId',             // Sent as filter field: "customerId"
     displayField: 'customerName', // Rendered in cell & exported to CSV
     sortField: 'customerName',    // Sent as sort field: "customerName"
     header: 'Müşteri',
     type: 'lookup',
     width: 165,
     lookup: { url: '/api/grids/orders/lookups/customers' },
     cell: { kind: 'text' },
   }
   ```

---

## 6. Built-in Cell Renderers, Inline Editing & Custom React Components

When `ColumnConfig.cell` is omitted, a default renderer is inferred from `type`: `number -> number`, `date -> date`, `datetime -> datetime`, `bool -> bool`, everything else -> `text`.

### All 14 Built-in `CellSpec` Kinds (`web/src/components/data-grid/cells.tsx`)

| `cell.kind` | Options | Rendering & Behavior |
|---|---|---|
| `text` | — | Single-line truncated text with `…` and full `title` hover tooltip. |
| `number` | — | Turkish locale formatting (`1.248`, `12.500,75`). |
| `date` | — | `dd.MM.yyyy` in `Europe/Istanbul` timezone. |
| `datetime` | — | `dd.MM.yyyy HH:mm` in `Europe/Istanbul` timezone. |
| `bool` | — | Read-only display: `✓` for `true`, `–` for `false` (`aria-label="Evet/Hayır"`). |
| `link` | `href?(row)`, `onClick?(row)`, `bold?` | Renders `<a href>` when `href` is provided, otherwise an action `<button>`. Empty values show `–`. Click does not select the row. |
| `badge` | `tones?: Record<string, Tone>` | Pill badge colored by value. Supported tones: `'gray'`, `'blue'`, `'green'`, `'amber'`, `'red'`, `'purple'`. |
| `progress` | `labelField?: string` | WAI-ARIA `progressbar` (`0–100`) with optional caption from `row[labelField]`. |
| `twoLine` | `subField?`, `subValue?(row)`, `subTones?`, `onClick?(row)` | Primary underlined value/button on top + optional secondary badge underneath. |
| `checkbox` | — | **Inline editable checkbox.** Persists via `PATCH {baseUrl}/{id}`. |
| `dropdown` | `options: Option[]` | **Inline editable select.** Persists via `PATCH {baseUrl}/{id}`. |
| `button` | `label: string`, `onClick(row)` | Inline row action button (stops propagation). |
| `icon` | `icon: ReactNode`, `label: string`, `onClick?(row)` | Icon button with required accessible `label` (`aria-label` + `title`). |
| `custom` | `render: ({ row, value }) => ReactNode` | Mounts any arbitrary React component inside the cell. |

### Cell Examples

```tsx
// 1) Two-line cell with dynamic sub-badge
{
  id: 'orderNo',
  header: 'Sipariş no',
  type: 'text',
  width: 130,
  cell: {
    kind: 'twoLine',
    subValue: (r) => (r.status === 'Bekliyor' && !r.workOrderNo ? 'Beklemede' : undefined),
    subTones: { 'Beklemede': 'amber' },
    onClick: (r) => navigate(`/orders/${r.id}`),
  },
}

// 2) Custom React component cell
const tl = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });
{
  id: 'unitPrice',
  header: 'Birim fiyat',
  type: 'number',
  width: 120,
  align: 'right',
  cell: {
    kind: 'custom',
    render: ({ value }) => (
      <span className="font-mono font-medium text-slate-800">
        {typeof value === 'number' ? tl.format(value) : '—'}
      </span>
    ),
  },
}

// 3) Conditional cell emphasis
{
  id: 'stockQty',
  header: 'Stok',
  type: 'number',
  align: 'right',
  emphasis: (r) =>
    Number(r.stockQty) === 0 ? 'danger' : Number(r.stockQty) < Number(r.minStock) ? 'warn' : undefined,
}
```

### How Inline Editing (`checkbox` & `dropdown`) Works

1. Changing an inline control applies an **optimistic UI update** without toggling row selection (`data-no-select` + `stopPropagation`).
2. `DataGrid` sends:
   ```http
   PATCH /api/grids/{screenKey}/{row.id}
   Authorization: Bearer <token>
   Content-Type: application/json

   { "field": "priority", "value": "Yüksek" }
   ```
   *(Note: `checkbox` cells send `"true"` or `"false"` as string values.)*
3. If the server responds with a non-2xx status (`400`, `403`, `404`, `500`) or a network error occurs, `DataGrid` automatically **rolls back** the cell to its previous value and displays an error toast.
4. **Backend allowlist:** Always restrict `MapPatch` to explicitly allowed fields and valid values (see `OrderGrid.cs`).

> **Custom interactive widget tip:** If your `custom` cell renders a clickable non-native element (such as a custom `<div>`), add the `data-no-select` attribute so clicking it does not toggle row selection (`<button>`, `<a>`, `<input>`, and `<select>` are excluded automatically).
>
> **XSS protection:** All built-in renderers output values as React text nodes (never `dangerouslySetInnerHTML`), safely rendering strings containing `<script>` or HTML markup as plain text.

---

## 7. Filtering, Searching & Sorting Rules

### Supported Filter Operators by Column Type

Filter popovers portal to `document.body` and automatically clamp to viewport edges.

| Column Type | Supported `op` Values | Required Fields | Behavior Notes |
|---|---|---|---|
| `text` | `contains`, `notContains`, `equals`, `startsWith`, `endsWith`, `empty`, `notEmpty` | `value` (except `empty`/`notEmpty`) | Turkish case-insensitive via `tr_lower()` (`İ/i`, `I/ı`). Escapes `%`, `_`, `\`. Input debounces 300 ms. |
| `number` | `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `between`, `empty`, `notEmpty` | `between`: `value` + `value2`; `empty`/`notEmpty`: none; others: `value` | Strictly parses Turkish decimal commas (`100,50`, `1.250,50`), Turkish dotted thousands (`1.250`, `1.000.000`), and dot decimals (`100.50`, `0.125`). Columns with `IsInteger: true` bind native `int4` parameters. |
| `date` / `datetime` | `today`, `yesterday`, `last7`, `last30`, `thisMonth`, `before`, `after`, `between`, `empty`, `notEmpty` | `before`/`after`: `value` (ISO-8601); `between`: `value` + `value2` | Day and month boundaries anchored to `Europe/Istanbul` (index-sargable). UI waits until required date input(s) are filled before querying. |
| `list` | `in`, `notIn` | `values: string[]` | Multi-select checkboxes + Exclude toggle (`notIn` includes `NULL` rows). |
| `bool` | `all`, `yes`, `no` | None | Choosing `all` clears the filter. |
| `lookup` | `in`, `notIn` | `values: string[]` (integer ID strings) | Debounced remote fetch (`GET {lookup.url}?q=...`) with cached display labels. |

### Global Search & Concurrency Safety

- Global search debounces **~300 ms**, resets to page `1`, and queries all `Searchable: true` columns with `tr_lower(col) LIKE tr_lower(@p)`.
- Stale in-flight requests are canceled via `AbortController` so slower responses never overwrite newer results.
- Row loading (`/query`), total count (`/count`), and tab counts (`/tab-counts`) run in parallel so rows render immediately without waiting for `COUNT(*)`.

### Sorting & Deep Pagination

- **Single sort:** Clicking a sortable header cycles `asc -> desc -> none`.
- **Multi-column sort:** `Shift + Click` appends/updates secondary sort columns (numbered `1`, `2`, `3`...).
- **Turkish collation:** `ColType.Text` and `ColType.List` columns automatically sort with `COLLATE tr_icu`.
- **Deterministic tie-breaker:** Every query appends `id DESC` so rows are never duplicated or skipped across page boundaries.
- **Deep pagination (`offset >= 5,000`):** The server switches to a `REPEATABLE READ` snapshot; when jumping into the second half of a result set (such as the last page), it mathematically reverses the sort order (`ASC/DESC`, `NULLS FIRST/LAST`, `id ASC`) and uses a deferred-join (`WITH _ids AS (...) JOIN ...`) so last-page jumps remain fast.

---

## 8. Top Toolbar Menu, Selection & Bulk Actions

### Menu Item Types (`GridConfig.menu`)

`menu` accepts three item types:
1. **Button (`MenuButton`, `type?: 'button'`):**
   - `id`, `label`, `icon?`
   - `style?: 'primary' | 'secondary' | 'danger'` (default `'secondary'`)
   - `permission?: string` — Hidden when missing from the `roles` prop (and enforced by the server).
   - `selection?: 'none' | 'one' | 'atLeastOne'` (default `'atLeastOne'`) — Disables the button when the selection rule is not met.
   - `isEnabled?: (ctx: MenuContext) => boolean` — Custom enable predicate (e.g. `(ctx) => ctx.count <= 10_000`).
   - `confirm?: { title: string; message: (count: number) => string }` — Shows a confirmation modal before executing.
   - `form?: ({ ctx, submit, cancel }) => ReactNode` — Shows a custom form modal; calling `submit(values)` forwards `values` to the server or `run`.
   - `action?: string` — Calls `POST {baseUrl}/bulk/{action}` automatically.
   - `run?: (ctx: MenuContext & { values?: unknown }) => Promise<void> | void` — Custom client handler (used when `action` is omitted); reloads grid data upon completion.
2. **Submenu (`MenuSubmenu`, `type: 'submenu'`):** `id`, `label`, `icon?`, `items: MenuItem[]`
3. **Separator (`MenuSeparator`, `type: 'separator'`):** Vertical divider in the toolbar, horizontal `<hr>` inside a submenu.

### `MenuContext` Fields

Passed to `isEnabled`, `form`, and `run`:

| Field | Type | Description |
|---|---|---|
| `count` | `number` | Total selected row count across all pages. |
| `mode` | `'ids' \| 'all'` | Explicit ID selection vs. *"All matching rows"* mode. |
| `rows` | `Row[]` | Selected row objects on the currently visible page only. |
| `selectedIds` | `number[]` | Sorted list of all selected IDs across pages (`mode === 'ids'`). |
| `excludedIds` | `number[]` | Sorted list of excluded IDs (`mode === 'all'`). |
| `selection` | `SelectionPayload` | Canonical server-ready selection payload. |
| `query` | `GridQueryState` | Active search, tab, filters, sort, and paging state. |

### Selection Mechanics

- Click a row or checkbox to toggle selection; `Shift + Click` selects a range on the current page.
- Selection is **preserved across page changes and sorting**, and **cleared** when search, column filters, or active tab changes.
- Selecting all rows on the current page when `total > rows.length` shows a banner offering **"Select all matching"** (`mode: 'all'`), where individual rows can then be unchecked (`excludedIds`).
- Explicit `ids` mode accepts up to **10,000** IDs; larger operations should use *"Select all matching"* (`allMatching`).

### Example: Form-Driven Bulk Action (`form` + `BindValues`)

To collect user input before executing a bulk update (see `OrdersScreen.tsx` and `OrderGrid.cs`):

**Frontend (`GridConfig.menu`):**
```tsx
{
  id: 'set-priority',
  label: 'Öncelik değiştir…',
  permission: 'wms.operator',
  action: 'set-priority',
  form: ({ ctx, submit, cancel }) => (
    <PriorityBulkForm ctx={ctx} submit={submit} cancel={cancel} />
  ),
}
// Calling submit({ priority: 'Yüksek', note: 'Urgent' }) sends
// "values": { "priority": "Yüksek", "note": "Urgent" } in POST {baseUrl}/bulk/set-priority.
```

**Backend (`BulkEndpoints.Map`):**
```csharp
new BulkAction(
    Key: "set-priority",
    Role: "wms.operator",
    EligibleSql: "status NOT IN ('Sevk edildi','İptal')",
    SetSql: "priority = @v_priority, note = CASE WHEN @v_note <> '' THEN @v_note ELSE note END",
    BindValues: (values, prms) =>
    {
        if (values is not { ValueKind: JsonValueKind.Object } obj)
            throw new GridValidationException("Form değerleri gerekli");

        var priority = obj.TryGetProperty("priority", out var p) ? p.GetString() : null;
        if (priority is not ("Yüksek" or "Normal" or "Düşük"))
            throw new GridValidationException("Geçersiz öncelik");

        var note = obj.TryGetProperty("note", out var n) ? (n.GetString() ?? "").Trim() : "";
        prms.Add(new NpgsqlParameter("v_priority", priority));
        prms.Add(new NpgsqlParameter("v_note", note));
    })
```

### Built-in Reliability Guarantees

1. **Partial Eligibility Summary:** Selected rows not matching `EligibleSql` are skipped and counted as `failed`. The server returns `{ selected, updated, failed }`, and the UI surfaces a toast (e.g. `"48 kayıt güncellendi, 2 kayıt güncellenemedi"`).
2. **Count-Mismatch Guard (`409 Conflict`):** In `allMatching` mode, if the live matching count differs from `expectedCount`, the server aborts and returns `409 { error: "count-mismatch", expected, actual }`. The UI prompts the user to confirm; confirming retries with `confirmCountChange: true` and the same `idempotencyKey`.
3. **Idempotency:** Every bulk call generates an RFC 4122 v4 UUID `idempotencyKey`. On network or `5xx` errors, the client retains the key for retries; the server serializes duplicate keys with `pg_advisory_xact_lock` and returns the stored JSON response from `grid_idempotency` without re-applying the update.
4. **Large-Scale Batching:** `allMatching` updates over 50,000 rows automatically run inside a single atomic transaction using deterministic PK keyset batches of **50,000 rows** (`CommandTimeout = 300s`).

---

## 9. Column Management, Persisted Layouts & Streaming CSV Export

### Column Management
- **Drag-and-drop reorder:** Drag any column header onto another (`arrayMove` semantics), or use the up/down controls in the footer **Columns** panel.
- **Resize:** Drag the right edge handle of any column header.
- **Show / Hide:** Toggle visibility in the **Columns** panel (`hideable: false` columns cannot be hidden).
- **Left Sticky Pinning:** Toggle the pin icon in the **Columns** panel to freeze columns on the left during horizontal scroll (the selection checkbox column is always pinned at `left: 0`).

### Persisted Layouts (`/layout`)
- Clicking **Save layout** (`PUT /layout`) stores the following JSONB document (up to 64 KB) per `(user_id, screen_key)` in `grid_user_configs`:
  ```json
  {
    "order": ["orderNo", "status", "customerId"],
    "widths": { "orderNo": 180 },
    "hidden": ["note"],
    "pinned": ["orderNo"],
    "sort": [{ "id": "orderDate", "dir": "desc" }],
    "filters": { "status": { "op": "in", "values": ["Bekliyor"] } },
    "pageSize": 50
  }
  ```
- **Reset to default (`DELETE /layout`):** Deletes the saved record and restores `GridConfig` defaults.
- **Schema evolution safety (`mergeLayout`):**
  - Newly added columns are appended to the end of existing users' layouts (`defaultVisible: false` respected).
  - Removed columns are silently ignored on load.
  - Columns marked `hideable: false` are forced visible even if hidden in an older saved layout.

### Streaming CSV Export (`POST /export`)
- Footer **Export (CSV)** offers two scopes: **Selected rows** (`scope: "selected"`) or **All matching filtered rows** (`scope: "filtered"`).
- Exports visible columns where `exportable !== false`, in the user's current column order and active sort order (`displayField ?? id`).
- Streams directly from PostgreSQL (`DataReader`) to the HTTP response without buffering 1M rows in memory.
- **Excel Turkish compatibility:** UTF-8 BOM (`EF BB BF`), `;` delimiter, `Europe/Istanbul` timestamps (`dd.MM.yyyy HH:mm`), Turkish number formatting, and `Evet/Hayır` booleans.
- **CSV Formula Injection Protection:** Text values beginning with `=`, `+`, `-`, `@`, `\t`, or `\r` are prefixed with `'`.
- Shows live transferred MB and a **Cancel** button (`AbortController` aborts both client download and server DB query).

---

## 10. HTTP API Contract & Examples

Every grid registered under `/api/grids/{screenKey}` exposes the following JSON/CSV endpoints:

### 1. Authenticate & Get Token
```bash
TOKEN=$(curl -s -X POST http://localhost:5050/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"manager","password":"manager123"}' | jq -r .token)
```

### 2. Query Page (`POST /query`)
```bash
curl -s -X POST http://localhost:5050/api/grids/orders/query \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "page": 1,
    "pageSize": 25,
    "sort": [{"field": "orderDate", "dir": "desc"}],
    "search": "İstanbul",
    "tab": "pending",
    "filters": [
      {"field": "channel", "op": "in", "values": ["Trendyol", "Hepsiburada"]},
      {"field": "quantity", "op": "gte", "value": "5"}
    ]
  }'
```
Response (`200 OK`):
```json
{ "rows": [ { "id": 998123, "orderNo": "ORD-0998123", "...": "..." } ], "page": 1, "pageSize": 25 }
```

### 3. Counts (`POST /count` & `POST /tab-counts`)
```bash
# Total count (includes active tab)
curl -s -X POST http://localhost:5050/api/grids/orders/count \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"search":"İstanbul","tab":"pending","filters":[]}'
# -> {"total": 1248}

# Tab counts (excludes active tab predicate)
curl -s -X POST http://localhost:5050/api/grids/orders/tab-counts \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"search":"İstanbul","filters":[]}'
# -> {"all": 5400, "pending": 1248, "processing": 910, "ready": 800, "shipped": 2100, "cancelled": 342}
```

### 4. Bulk Action (`POST /bulk/{action}`)
```bash
curl -s -X POST http://localhost:5050/api/grids/orders/bulk/set-priority \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "idempotencyKey": "550e8400-e29b-41d4-a716-446655440000",
    "confirmCountChange": false,
    "values": { "priority": "Yüksek", "note": "Urgent dispatch" },
    "selection": {
      "mode": "allMatching",
      "query": { "tab": "pending", "filters": [] },
      "excludedIds": [101, 205, 309],
      "expectedCount": 1245
    }
  }'
# -> {"selected": 1245, "updated": 1245, "failed": 0}
```

### 5. Inline Cell Update (`PATCH /{id}`)
```bash
curl -s -X PATCH http://localhost:5050/api/grids/orders/1001 \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"field":"isGift","value":"true"}'
```

### 6. Layout & Export Endpoints
- `GET /api/grids/{key}/layout` → `200 OK` (layout JSON) or `404 Not Found`
- `PUT /api/grids/{key}/layout` → `204 No Content`
- `DELETE /api/grids/{key}/layout` → `204 No Content`
- `POST /api/grids/{key}/export` → `text/csv; charset=utf-8` stream (`scope`, `selection?`, `query`, `columns: [{field, header}]`)

---

## 11. Keyboard Navigation & Accessibility

`DataGrid` implements WAI-ARIA `role="grid"` navigation with zero React re-renders during cell movement:

| Shortcut | Action |
|---|---|
| `↑` / `↓` / `←` / `→` | Move focus across cells |
| `Home` / `End` | Jump to first / last cell in the current row |
| `Ctrl+Home` / `Cmd+Home` | Jump to the first cell of the first row |
| `Ctrl+End` / `Cmd+End` | Jump to the last cell of the last row |
| `Space` / `Shift+Space` | Toggle row selection (range select with `Shift`) when a cell is focused |
| `Enter` | Focus or activate an interactive control inside the focused cell |
| `Escape` | Close an open filter popover, submenu, or modal dialog |
| `Shift + Click Header` | Add or toggle a secondary column in multi-column sort |
| Page number input + `Enter` | Jump directly to the entered page number |

---

## 12. Footer Upload Hook & Theming

### Wiring a Custom Upload Modal (`config.onUpload`)

The footer **Upload (`Veri yükle`)** button opens a built-in placeholder modal by default. Pass `config.onUpload` to open your own import flow:

```tsx
export function ShipmentsScreen({ authToken, roles }: Props) {
  const [importOpen, setImportOpen] = useState(false);
  const config = useMemo(() => ({ ...shipmentsConfig, onUpload: () => setImportOpen(true) }), []);
  return (
    <>
      <DataGrid config={config} authToken={authToken} roles={roles} />
      {importOpen && <MyImportModal onClose={() => setImportOpen(false)} />}
    </>
  );
}
```
> **Tip:** `DataGrid` re-fetches `/layout` whenever the `config` object reference changes. Always declare `GridConfig` at module scope or wrap dynamic configs in `useMemo`.

### Theme CSS Custom Properties (`web/src/index.css`)

All visual tokens are controlled via 38 CSS custom properties defined on `:root` (overridable globally or on any wrapper container):

| Group | CSS Custom Properties |
|---|---|
| **Typography & Geometry** | `--grid-font-family`, `--grid-font-size`, `--grid-row-height`, `--grid-header-height`, `--grid-cell-px`, `--grid-toolbar-px`, `--grid-toolbar-py`, `--grid-radius`, `--grid-control-radius` |
| **Surfaces & Borders** | `--grid-surface`, `--grid-surface-subtle`, `--grid-header-bg`, `--grid-toolbar-bg`, `--grid-border`, `--grid-border-subtle`, `--grid-row-border`, `--grid-control-hover` |
| **Text** | `--grid-text`, `--grid-text-secondary`, `--grid-text-muted` |
| **Interactive & Row States** | `--grid-accent`, `--grid-accent-fg`, `--grid-link`, `--grid-row-hover`, `--grid-row-selected`, `--grid-row-selected-hover`, `--grid-filter-active`, `--grid-focus-ring` |
| **Semantic Feedback** | `--grid-danger`, `--grid-danger-text`, `--grid-danger-bg`, `--grid-danger-border`, `--grid-warn-text`, `--grid-warn-bg`, `--grid-warn-border`, `--grid-success-text`, `--grid-success-bg`, `--grid-success-border` |

Example: compact density and custom brand palette for a specific screen:

```css
.compact-grid {
  --grid-row-height: 26px;
  --grid-font-size: 11px;
  --grid-accent: #0f766e;
  --grid-toolbar-bg: #f0fdfa;
  --grid-row-selected: #ccfbf1;
}
```

---

## 13. Row Expansion & Detail Panels (`GridConfig.detail`)

Any screen can opt into server-loaded per-row detail panels purely via configuration—screens that omit `detail` (such as Product Catalog) do not render an expand button or column.

### Configuration (`RowDetailConfig`)

```tsx
export const ordersConfig: GridConfig = {
  screenKey: 'orders',
  baseUrl: '/api/grids/orders',
  editPermission: 'wms.operator', // Disables inline dropdown/checkbox when user lacks this role
  detail: {
    url: (row) => `/api/grids/orders/${row.id}/detail`,
    isEmpty: (d) => !(d as OrderDetailPayload)?.items?.length,
    emptyText: 'Bu siparişe ait ürün satırı bulunamadı.',
    render: ({ data }) => <OrderDetailView data={data as OrderDetailPayload} />,
  },
  columns: [/* ... */],
};
```

- **Lazy & Cancellable:** Detail data is requested only when a row is expanded (`GET /api/grids/{screen}/{id}/detail` with `Authorization: Bearer`) and never added to the main list query. Collapsing a row or refreshing/changing page/sort/search/filter/tab aborts any in-flight detail request via `AbortController` and collapses open rows.
- **Selection Isolation & Multi-Open:** Clicking or toggling the expand button next to the checkbox never alters row selection or the selected counter. Multiple rows may remain expanded at once.
- **Viewport-Sticky Layout:** Expanded panels use `sticky left-0` sized to the scroll container's visible `clientWidth`, so they remain readable during horizontal scrolling.
- **Isolated Row States:** Loading, empty, and error states (with per-row **"Tekrar dene"** retry) appear solely inside that row's detail area while the rest of the grid stays interactive.
- **Keyboard & Accessibility:** Expand buttons expose `aria-expanded` and respond to `Enter` and `Space`; `Tab` reaches controls inside the detail area; arrow-key row navigation skips smoothly across expanded rows.
- **Persistence & Export:** Expanded rows are never persisted to `/layout` and never included in CSV exports.
- **Server Authorization & Integer Columns:** Detail endpoints enforce JWT authorization via `GridAuth.RequireRole(http, Definition.ReadRole)`. For integer columns (`int4`), set `IsInteger: true` on `GridColumn` so PostgreSQL receives native `int` parameters and uses column histograms accurately.

---

## 14. Troubleshooting & Common Pitfalls

| Symptom / Error | Likely Cause | Fix |
|---|---|---|
| `400 Geçersiz sıralama kolonu` / `Geçersiz filtre kolonu` | Frontend `ColumnConfig.id` or `sortField` does not match a `Field` in backend `GridDefinition.Columns`, or `Sortable`/`Filterable` is `false`. | Verify exact `camelCase` spelling and flags in `GridDefinition.Columns`. |
| `400 Sayfa boyutu 10, 25, 50 veya 100 olmalı` | An unsupported `pageSize` was sent. | Use only `10`, `25`, `50`, or `100` for `defaultPageSize`. |
| `401 Oturum gerekli` | `authToken` was omitted, expired (8h TTL), or missing the `Authorization: Bearer` header. | Authenticate via `POST /api/auth/login` and pass `authToken` to `<DataGrid />`. |
| `403 Bu işlem için yetkiniz yok` | User's JWT `roles` claim lacks the required role (`ReadRole`, `ExportRole`, `BulkAction.Role`, or `wms.operator` for `PATCH`). | Sign in with an account holding that role; spoofed `X-Roles` headers are ignored. |
| Inline checkbox/dropdown reverts immediately | Missing `MapPatch("/{id:long}")` endpoint, field not in patch allowlist, or user lacks `wms.operator`. | Add an allowlisted `MapPatch` handler (see `OrderGrid.cs` / `ProductGrid.cs`) and check the toast error message. |
| Bulk action opens `409 count-mismatch` dialog | Matching row count changed between selection and execution in `allMatching` mode. | Expected safeguard; clicking "Continue" retries safely with `confirmCountChange: true`. |
| Switching users keeps previous user's layout | `<DataGrid />` stayed mounted across user switches. | Mount with `<DataGrid key={session.user} ... />`. |
| Slow queries on a new 1M+ row table | Missing `(col DESC NULLS LAST, id DESC)` B-tree index or `gin (tr_lower(col) gin_trgm_ops)` trigram index. | Apply the index recipes in [Step 1](#step-1-database-table--indexes) and run `ANALYZE your_table;`. |
| `/layout` keeps re-fetching on every render | `config` object is recreated inline on every render. | Define `GridConfig` at module scope or memoize it with `useMemo`. |
