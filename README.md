# Reusable Server-Side Data-Grid Component

> **Türkçe dokümantasyon için:** [README.tr.md](README.tr.md)

A reusable, configuration-driven enterprise Data-Grid component built with **React 19 + TypeScript**, **ASP.NET Core (.NET 10)**, and **PostgreSQL 16**. New list screens are created purely through declarative configuration (columns, menu actions, tabs, and data source) without modifying the grid component code.

All data operations (paging, multi-column sorting, global search, per-column filtering, counting, bulk actions, and streaming CSV export) execute server-side against real **1,000,000-row PostgreSQL tables**.

---

## Documentation Index

| Document | English | Türkçe |
|---|---|---|
| Overview, Architecture & Quick Start | [README.md](README.md) | [README.tr.md](README.tr.md) |
| Developer Usage Guide (Screens, Columns, Cells, Menu) | [docs/USAGE_GUIDE.md](docs/USAGE_GUIDE.md) | [docs/USAGE_GUIDE.tr.md](docs/USAGE_GUIDE.tr.md) |
| Performance Benchmarks (1M Rows, p95 & Render) | [docs/PERFORMANCE.md](docs/PERFORMANCE.md) | [docs/PERFORMANCE.md](docs/PERFORMANCE.md) |
| Libraries & Licenses | [docs/LIBRARIES.md](docs/LIBRARIES.md) | [docs/LIBRARIES.md](docs/LIBRARIES.md) |

---

## Key Capabilities

- **Server-Side Data Engine (1M+ rows):** Only the active page (10, 25, 50, or 100 rows; >100 rejected by server) is transferred to the browser.
- **Deterministic Multi-Column Sorting:** Click toggles `asc -> desc -> none`; `Shift + Click` enables multi-column sort. Every query appends a unique ID tie-breaker (`id DESC`) so rows are never duplicated or skipped across pages.
- **Turkish Locale Accuracy:** Case-insensitive search handles `İ/i` and `I/ı` accurately via a custom immutable `tr_lower()` function backed by `pg_trgm` GIN indexes; sorting uses PostgreSQL ICU collation (`tr-TR`) for both text and list columns; numeric filters strictly parse Turkish decimal commas (`100,50`, `1.250,50`), dotted thousands (`1.250`, `1.000.000`), and dot decimals (`100.50`, `0.125`), binding native `int4` parameters on integer columns.
- **Deep Pagination & Index Alignment:** All `DESC` indexes match `DESC NULLS LAST, id DESC` (default load ~2 ms p95). Deep offsets (`>= 5,000`) use a `REPEATABLE READ` snapshot with inverse-order flip-sort + deferred join, keeping last-page jumps across all columns well under 1 s.
- **Typed Column Filters:** Text (`contains`, `notContains`, `equals`, `startsWith`, `endsWith`, `empty`, `notEmpty`), Number (`=`, `≠`, `>`, `≥`, `<`, `≤`, `between`, `empty`, `notEmpty`), Date/DateTime (`today`, `yesterday`, `last7`, `last30`, `thisMonth`, `before`, `after`, `between`, `empty`, `notEmpty` — waits for required inputs before querying), List (multi-select + exclude), Boolean (`all`, `yes`, `no`), and remote server-side Lookup. Filter popovers portal to `document.body` with viewport edge clamping and accessible keyboard focus management.
- **Race-Condition & Latency Safety:** Global search debounces (~300 ms), stale requests are canceled via `AbortController`, and `COUNT(*)` runs in parallel so rows render without blocking.
- **Rich Cell Renderers, Inline Editing & Row Expansion:** Built-in types (`text`, `number`, `date`, `datetime`, `link`, `badge`, `checkbox`, `dropdown`, `button`, `icon`, `progress`, `twoLine`) plus `custom` for mounting any external React component. Inline controls respect `editPermission` (disabled for read-only viewers), preserve emphasis colors (`text-inherit`), do not trigger row selection, persist via `PATCH`, and automatically roll back on failure. Optional per-row expandable detail panels (`GridConfig.detail`) load lazily per row with `AbortController` cancellation, sticky viewport-wide layout, isolated loading/empty/error states, and zero impact on selection, layout persistence, or CSV export. Full WAI-ARIA arrow-key, `Home`/`End`, `Space`, and `Enter` keyboard navigation is built in, with 38 `--grid-*` CSS theme tokens.
- **Server-Verified Auth (HS256 JWT) & Scalable Bulk Actions:** Identity and roles are enforced exclusively on the server via HMAC-SHA256 signed Bearer tokens (`POST /api/auth/login`, `GET /api/auth/me`) across all read, detail, layout, export, patch, and bulk endpoints (`401`/`403`); spoofable `X-Roles`/`X-User` headers are ignored, and `Auth:SigningKey` is mandatory outside `Development`. Bulk actions support form inputs (`BulkRequest.Values` + parameterized binding), cross-page `MenuContext`, `expectedCount` verification (`409`), retry key retention across network/`4xx`/`5xx` failures + server `pg_advisory_xact_lock` idempotency, and 50,000-row PK keyset batching (`CommandTimeout = 300s`).
- **Column Management & Persisted User Layouts:** Drag-and-drop column reordering (`arrayMove`), column resizing, show/hide panel, left sticky pinning, and per-user/per-screen server persistence (`GET/PUT/DELETE /layout`) with *"Reset to default"*. Newly added columns are appended safely; removed columns are ignored.
- **Streaming CSV Export:** Exports either selected rows or all matching filtered rows in the visible column order and active sort order with `Europe/Istanbul` timestamps matching the grid display. Streams directly from PostgreSQL without buffering 1M rows in memory, supports cancellation, emits UTF-8 BOM + `;` delimiter for Excel Turkish compatibility, and neutralizes formula injection (`=`, `+`, `-`, `@`).
- **Two Configuration-Driven Demo Screens:**
  1. **Orders (`orders`, 1,000,000 rows):** Matches the reference Orders screen design.
  2. **Product Catalog (`catalog-products`, 1,000,000 rows):** Built with different columns, tabs, custom React cells, and bulk actions without modifying `DataGrid`.

---

## Architecture

```
ecommerce-wms/
├── backend/
│   ├── Dockerfile
│   ├── Wms.Api/
│   │   ├── Program.cs                  # API host, NpgsqlDataSource, CORS, OpenAPI/Scalar
│   │   └── Grid/
│   │       ├── GridAuth.cs             # HS256 JWT issuer/verifier & 401/403 RBAC helpers
│   │       ├── GridModels.cs           # Allowlisted GridDefinition, column & query contracts
│   │       ├── GridQueryBuilder.cs     # Parameterized SQL builder, Turkish collation/search, native int4 filters
│   │       ├── GridEndpoints.cs        # POST /query (deep flip-sort), /count, /tab-counts
│   │       ├── BulkEndpoints.cs        # POST /bulk/{action} (idempotency, 50k keyset batching, form values, 409)
│   │       ├── LayoutAndExport.cs      # GET/PUT/DELETE /layout, POST /export (streaming CSV, Europe/Istanbul)
│   │       ├── OrderGrid.cs            # Orders demo definition + detail + customer lookup + cell PATCH
│   │       └── ProductGrid.cs          # Second demo screen (Product Catalog) definition
│   └── Wms.Api.Tests/
│       └── GridQueryBuilderTests.cs    # xUnit unit tests (46 tests)
├── db/
│   ├── 001_orders_schema.sql           # pg_trgm, tr_icu collation, tr_lower(), core tables
│   ├── 002_seed_orders.sql             # 1,000,000 synthetic orders + B-tree & GIN indexes
│   └── 003_catalog_products.sql        # 1,000,000 synthetic catalog products + indexes
├── web/
│   ├── Dockerfile & nginx.conf
│   └── src/
│       ├── App.tsx                     # Demo shell switching between the two screens
│       ├── index.css                   # CSS custom properties (theme tokens)
│       ├── components/data-grid/
│       │   ├── DataGrid.tsx            # Reusable Data-Grid component
│       │   ├── GridMenu.tsx            # Declarative top toolbar menu
│       │   ├── cells.tsx               # Built-in & custom cell renderers
│       │   ├── filters.tsx             # Typed column filter popovers & inputs
│       │   ├── layout.ts               # Layout defaults & schema-evolution merge
│       │   ├── useGridData.ts          # AbortController fetching + parallel count/tabs
│       │   ├── format.ts               # Turkish number/date formatting
│       │   ├── types.ts                # Public configuration types
│       │   ├── layout.test.ts          # Unit tests (layout merge, formatting)
│       │   └── DataGrid.test.tsx       # Component E2E, XSS, selection & 100x20 render test
│       └── screens/
│           ├── OrdersScreen.tsx        # Demo 1: Orders (config only)
│           └── ProductCatalogScreen.tsx# Demo 2: Product Catalog (config only)
├── tests/
│   ├── integration/
│   │   ├── test_acceptance.py          # Pagination, deep search, TR search/collation, detail, Demo 2
│   │   ├── test_bulk.py                # Select-all-exclude-3, form bulk, idempotency, 409, 401/403, PATCH
│   │   └── test_layout_export.py       # Cross-client layout persistence, CSV Istanbul timestamps & counts
│   └── e2e/
│       └── run_e2e.mjs                 # Real headless Chrome CDP end-to-end suite (9 tests)
├── scripts/
│   └── perf_p95.py                     # 1M-row repeated p50/p95/max benchmark runner
├── docs/
│   ├── USAGE_GUIDE.md / .tr.md
│   ├── PERFORMANCE.md
│   └── LIBRARIES.md
└── docker-compose.yml                  # Single-command PostgreSQL + API + Web stack
```

---

## Quick Start

### Option A: Docker Compose (Single Command)
> Note: On first boot, PostgreSQL automatically runs `db/001..003*.sql` to seed both 1M-row tables (~45–60s).

```bash
docker compose up --build
```
- Web UI: `http://localhost:5173`
- API & OpenAPI Scalar UI: `http://localhost:5050/scalar/v1`

*(Note: Docker was not installed on the local development host where tests were executed, so `docker-compose.yml` and the Dockerfiles are provided ready-to-run and verified statically; all runtime tests and benchmarks were executed directly against local PostgreSQL 16 + .NET 10 + Vite.)*

### Option B: Local Development (PostgreSQL 16 + .NET 10 + Node 20+)

1. **Create database, schema, and 1M synthetic datasets:**
   ```bash
   psql -d ecommerce_wms -v ON_ERROR_STOP=1 -f db/001_orders_schema.sql
   psql -d ecommerce_wms -v ON_ERROR_STOP=1 -f db/002_seed_orders.sql
   psql -d ecommerce_wms -v ON_ERROR_STOP=1 -f db/003_catalog_products.sql
   ```
   *(Update `backend/Wms.Api/appsettings.json` if your PostgreSQL database name/user differs.)*

2. **Start the API:**
   ```bash
   dotnet run --project backend/Wms.Api --urls http://localhost:5050
   ```

3. **Start the React Web UI:**
   ```bash
   npm install --prefix web
   npm run dev --prefix web
   ```
   Open `http://localhost:5173`.

---

## Running Tests & Benchmarks

```bash
# Backend unit tests (xUnit — 46 tests)
dotnet test backend/Wms.Api.Tests

# Frontend unit, component, XSS & 100x20 render tests (Vitest — 21 tests)
npm test --prefix web

# Integration & acceptance tests (requires running API on :5050)
python3 tests/integration/test_acceptance.py
python3 tests/integration/test_layout_export.py
python3 tests/integration/test_bulk.py

# Real headless Chrome end-to-end tests (requires running API :5050 & Web :5173)
node tests/e2e/run_e2e.mjs

# Repeated 1M-row p50/p95/max + concurrent server benchmark
python3 scripts/perf_p95.py
```

---

## API Reference (Per Grid Screen)

Every grid screen registered via `GridEndpoints.Map`, `LayoutAndExport.Map`, and `BulkEndpoints.Map` under `/api/grids/{screenKey}` exposes:

| Method & Path | Description |
|---|---|
| `POST /api/auth/login` | Issues a server-signed HS256 JWT Bearer token (`manager`, `operator`, `viewer`, `guest`). |
| `GET /api/auth/me` | Returns server-verified identity and roles from the active Bearer token. |
| `POST /query` | Paginated, sorted, filtered rows (`pageSize ∈ {10,25,50,100}`). Requires `wms.viewer`. |
| `POST /count` | Total count matching search, filters, and active tab. Requires `wms.viewer`. |
| `POST /tab-counts` | Per-tab counts matching search and column filters. Requires `wms.viewer`. |
| `POST /bulk/{action}` | Idempotent, form-capable, keyset-batched bulk action (`ids` or `allMatching + excludedIds + expectedCount + values`). Enforces server JWT role (`401`/`403`) and count check (`409`). |
| `PATCH /{id}` | Inline single-cell update restricted to an allowlist of editable columns. Requires `wms.operator`. |
| `GET / PUT / DELETE /layout` | Load, save, or reset per-user (JWT `sub`) and per-screen layout JSON. Requires `wms.viewer`. |
| `POST /export` | Streaming UTF-8 BOM `;`-delimited CSV export (`selected` or `filtered`) with `Europe/Istanbul` timestamps. Requires `wms.viewer`. |
| `GET /{id}/detail` | Lazy server-loaded row detail endpoint (Orders demo: SKU, product name, quantity matching order totals). Requires `wms.viewer`. |
| `GET /lookups/{name}?q=` | Remote lookup search for lookup-typed columns. Requires `wms.viewer`. |

---

## Acceptance Criteria Verification

| Criterion | Status | Verification |
|---|---|---|
| Performance targets met on 1,000,000 rows | PASS | [docs/PERFORMANCE.md](docs/PERFORMANCE.md) (`perf_p95.py` + `DataGrid.test.tsx`) |
| No duplicate or skipped rows across consecutive pages | PASS | `test_acceptance.py` (`ORDER BY ..., id DESC`) |
| Record on a deep page found via search & filter | PASS | `test_acceptance.py` (page 10,000 → page 1) |
| Select all, exclude 3 records, change status: exact records updated | PASS | `test_bulk.py` |
| Saved layout loads identically in another browser/client | PASS | `test_layout_export.py` + `tests/e2e/run_e2e.mjs` (server-persisted by JWT `sub` + `screen_key`) |
| `"İstanbul"` / `"istanbul"` and `"ISPARTA"` / `"ısparta"` search accuracy | PASS | `test_acceptance.py` (`tr_lower()` + `pg_trgm`) |
| CSV export matches grid row count without corruption | PASS | `test_layout_export.py` + 1M streaming export test (1.46s, constant RSS) |
| Second demo screen works without modifying grid component code | PASS | `ProductCatalogScreen.tsx` + `test_acceptance.py` + `run_e2e.mjs` (1M rows, detail disabled by config) |
| Expandable row detail (lazy server load, isolated errors, keyboard, selection-safe) | PASS | `OrderGrid.cs` (`1.3 ms p95`) + `DataGrid.test.tsx` + `test_acceptance.py` + `run_e2e.mjs` |
