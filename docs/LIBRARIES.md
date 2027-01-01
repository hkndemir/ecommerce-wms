# Libraries & Licenses / Kullanılan Kütüphaneler ve Lisansları

All third-party dependencies use permissive open-source licenses compatible with unrestricted commercial use. No paid or commercially restricted libraries are used.

Tüm üçüncü parti kütüphaneler ticari kullanıma açık (permissive) lisanslıdır. Ücretli veya ticari kullanımı kısıtlayan hiçbir kütüphane kullanılmamıştır.

---

## Frontend (`web/package.json`)

| Package / Paket | Version / Sürüm | Purpose / Kullanım Amacı | License / Lisans |
|---|---|---|---|
| `react`, `react-dom` | `^19.0.0` | UI library / Arayüz kütüphanesi | MIT |
| `@tanstack/react-table` | `^8.21.3` | Headless table engine (column sizing, pinning, ordering, visibility) | MIT |
| `lucide-react` | `^0.475.0` | SVG icons / İkon seti | ISC |
| `tailwindcss`, `@tailwindcss/vite` | `^4.0.9` | Utility styling & CSS theme variables / Stil ve tema değişkenleri | MIT |
| `typescript` | `^5.7.3` | Static typing / Tip güvenliği | Apache-2.0 |
| `vite` / `@vitejs/plugin-react` | `^6.2.0` / `^4.3.4` | Dev server & production bundler / Geliştirme ve derleme | MIT |
| `vitest` (dev) | `^5.1.2` | Unit & render benchmark runner / Test koşucusu | MIT |
| `jsdom` (dev) | `^29.1.1` | Browser DOM test environment / Test DOM ortamı | MIT |
| `@testing-library/react` / `@testing-library/user-event` (dev) | `^16.3.3` / `^14.6.15` | Component behavior tests / Bileşen testleri | MIT |

## Backend (`backend/Wms.Api` & `backend/Wms.Api.Tests`)

| Package / Paket | Version / Sürüm | Purpose / Kullanım Amacı | License / Lisans |
|---|---|---|---|
| ASP.NET Core (.NET 10) | `10.0` | Web API runtime / Web API çalışma zamanı | MIT |
| `Npgsql` | `10.0.0` | PostgreSQL ADO.NET driver (parameterized SQL & streaming reader) | PostgreSQL License |
| `Microsoft.AspNetCore.OpenApi` | `10.0.16` | Built-in OpenAPI document generation / OpenAPI şeması | MIT |
| `Scalar.AspNetCore` | `2.1.1` | Interactive OpenAPI UI / API dokümantasyon arayüzü | MIT |
| `xUnit`, `Microsoft.NET.Test.Sdk` (test) | `2.9.2` / `17.12.0` | Backend unit test framework / Backend birim testleri | Apache-2.0 / MIT |

## Database / Veritabanı

| Component / Bileşen | Version / Sürüm | Purpose / Kullanım Amacı | License / Lisans |
|---|---|---|---|
| PostgreSQL + `pg_trgm` | `16` | 1M-row relational storage, trigram text search, ICU `tr-TR` collation | PostgreSQL License |
