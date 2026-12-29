# Data-Grid Developer Usage Guide

> **Türkçe kılavuz:** [USAGE_GUIDE.tr.md](USAGE_GUIDE.tr.md)

This guide explains how to add a new list screen, column, cell type, custom React component, or top menu action purely through configuration — without changing `DataGrid` source code.

---

## 1. Adding a New Screen

### Backend (`backend/Wms.Api/Grid/`)
1. Define a static `GridDefinition` with allowlisted columns and optional tabs (see `ProductGrid.cs`):
   ```csharp
   public static readonly GridDefinition Definition = new(
       Key: "shipments",
       Table: "shipments",
       IdColumn: "id",
       Columns:
       [
           new("id", "id", ColType.Number, Filterable: false),
           new("trackingNo", "tracking_no", ColType.Text, Searchable: true),
           new("status", "status", ColType.List),
           new("createdAt", "created_at", ColType.Date),
       ],
       Tabs:
       [
           new("all", "TRUE"),
           new("inTransit", "status = 'Yolda'"),
       ]);
   ```
2. Register the shared endpoints on a route group:
   ```csharp
   var g = app.MapGroup("/api/grids/shipments").WithTags("Shipments Grid");
   GridEndpoints.Map(g, Definition, ds);         // POST /query, /count, /tab-counts
   LayoutAndExport.Map(g, Definition, ds);       // GET/PUT/DELETE /layout, POST /export
   BulkEndpoints.Map(g, Definition, ds, [...]);  // POST /bulk/{action}
   ```
3. Call `app.MapShipmentGrid(gridDs);` in `backend/Wms.Api/Program.cs`.

### Frontend (`web/src/screens/`)
Declare a `GridConfig` object and pass it to `<DataGrid />`:

```tsx
import { DataGrid } from '../components/data-grid/DataGrid';
import type { GridConfig } from '../components/data-grid/types';

export const shipmentsConfig: GridConfig = {
  screenKey: 'shipments',
  title: 'Sevkiyatlar',
  itemLabel: 'sevkiyat',
  baseUrl: '/api/grids/shipments',
  defaultSort: [{ id: 'createdAt', dir: 'desc' }],
  columns: [
    { id: 'trackingNo', header: 'Takip no', type: 'text', width: 150 },
    { id: 'status', header: 'Durum', type: 'list', width: 120, options: [{ value: 'Yolda', label: 'Yolda' }] },
    { id: 'createdAt', header: 'Tarih', type: 'datetime', width: 140 },
  ],
};

export function ShipmentsScreen() {
  return <DataGrid config={shipmentsConfig} roles={['wms.operator']} />;
}
```

---

## 2. Adding or Configuring Columns

- **Backend allowlist:** Add the column to `GridDefinition.Columns`. Any client request referencing an unlisted column for sorting, filtering, or export is rejected with HTTP `400`.
- **Frontend `ColumnConfig` options:**
  - `type`: `'text' | 'number' | 'date' | 'datetime' | 'list' | 'bool' | 'lookup'`
  - `sortable`, `filterable`, `hideable`, `exportable`, `defaultVisible` (all default to `true`)
  - `width`, `minWidth`, `align` (`'left' | 'right' | 'center'`)
  - `displayField` / `sortField`: decouples the filter key from display/sort fields (e.g., filter by `customerId` lookup while displaying and sorting by `customerName`).
  - **Layout forward-compatibility:** Adding a column later appends it to the end of existing users' saved layouts; removing a column is safely ignored on load.

---

## 3. Built-in Cell Types & Custom React Components

Set `ColumnConfig.cell` to choose a built-in renderer (`web/src/components/data-grid/cells.tsx`):

| `cell.kind` | Behavior |
|---|---|
| `text`, `number`, `date`, `datetime`, `bool` | Default formatted display with Turkish locale (`1.248`, `dd.MM.yyyy`, `dd.MM.yyyy HH:mm`) and ellipsis + hover tooltip. |
| `link` | Clickable link or action button (`href` or `onClick`). |
| `badge` | Pill badge mapped via `tones` (`gray`, `blue`, `green`, `amber`, `red`, `purple`). |
| `progress` | Progress bar with optional caption from `labelField`. |
| `twoLine` | Primary value with a secondary badge from `subField` or `subValue(row)`. |
| `checkbox`, `dropdown` | Inline editable controls. Do not trigger row selection; persist via `PATCH {baseUrl}/{id}` and roll back with a toast on server error. |
| `button`, `icon` | Inline row action controls (click stops propagation). |
| `custom` | Mounts any arbitrary React component: |

```tsx
{
  id: 'unitPrice',
  header: 'Birim fiyat',
  type: 'number',
  align: 'right',
  cell: {
    kind: 'custom',
    render: ({ row, value }) => (
      <span className="font-mono font-semibold">{String(value)} TL</span>
    ),
  },
}
```

---

## 4. Adding Top Menu Buttons & Bulk Actions

Add buttons, `submenu` groups, or `separator` entries in `GridConfig.menu`:

```tsx
menu: [
  {
    id: 'dispatch',
    label: 'Sevk Et',
    style: 'primary',                 // 'primary' | 'secondary' | 'danger'
    permission: 'wms.operator',       // Hidden if missing; also enforced by server X-Roles
    selection: 'atLeastOne',          // 'none' | 'one' | 'atLeastOne'
    isEnabled: (ctx) => ctx.count <= 10_000,
    confirm: {
      title: 'Sevk onayı',
      message: (n) => `${n} kayıt sevk edilecek.`,
    },
    action: 'dispatch',               // Calls POST {baseUrl}/bulk/dispatch with idempotencyKey
  },
]
```

On the backend, register the matching `BulkAction` in `BulkEndpoints.Map(...)`:

```csharp
new BulkAction(
    Key: "dispatch",
    Role: "wms.operator",
    EligibleSql: "status = 'Hazır'",
    SetSql: "status = 'Yolda'")
```

Non-eligible selected rows are automatically counted and returned as `failed` so the UI displays a clear summary (e.g., `"48 kayıt güncellendi, 2 kayıt güncellenemedi"`).

---

## 5. Footer Upload Hook & Theming

- **Upload button (`Veri yükle`):** Opens a built-in placeholder modal by default. Pass `config.onUpload` to wire an external upload dialog.
- **Theme variables:** Colors, font size, selection highlight, hover states, and active filter tint are controlled via CSS custom properties in `web/src/index.css` (`--grid-font-size`, `--grid-accent`, `--grid-link`, `--grid-header-bg`, `--grid-toolbar-bg`, `--grid-row-hover`, `--grid-row-selected`, `--grid-row-selected-hover`, `--grid-filter-active`).
