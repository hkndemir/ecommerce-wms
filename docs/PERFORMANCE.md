# Performance Benchmark Results / Performans Ölçüm Sonuçları (1,000,000 Rows)

## Environment / Ortam
- **Dataset / Veri Seti:** 1,000,000 synthetic orders (`db/002_seed_orders.sql`) + 1,000,000 synthetic catalog products (`db/003_catalog_products.sql`)
- **Database / Veritabanı:** PostgreSQL 16 (`pg_trgm` GIN indexes + ICU `tr-TR` collation + composite B-tree indexes)
- **Backend:** ASP.NET Core (.NET 10, `Npgsql`)
- **Methodology / Yöntem:** `scripts/perf_p95.py` — 1 warm-up + 20 consecutive runs per operation

---

## 1. Server Response Times / Sunucu Cevap Süreleri (p50 / p95 / max)

| Operation / İşlem | Target (p95) / Hedef | p50 | p95 | max | Result / Durum |
|---|---:|---:|---:|---:|---|
| Initial load / İlk yükleme (`query`, 50 rows) | ≤ 1,000 ms | 47.2 ms | **52.9 ms** | 265.5 ms | PASS / GEÇTİ |
| Page change / Sayfa geçişi (page 2) | ≤ 500 ms | 45.8 ms | **55.3 ms** | 57.8 ms | PASS / GEÇTİ |
| Jump to last page / Son sayfaya atlama (page 20,000) | ≤ 1,000 ms | 461.6 ms | **607.6 ms** | 686.0 ms | PASS / GEÇTİ |
| Sort / Sıralama (`customerName`, Turkish `tr_icu`) | ≤ 1,000 ms | 181.4 ms | **215.3 ms** | 275.5 ms | PASS / GEÇTİ |
| Column filter / Kolon filtresi (`status = Bekliyor`) | ≤ 1,000 ms | 1.1 ms | **1.5 ms** | 3.0 ms | PASS / GEÇTİ |
| Full-table contains / Tüm tabloda "içerir" (`istanbul`) | ≤ 1,000 ms | 1.8 ms | **2.1 ms** | 2.2 ms | PASS / GEÇTİ |
| Full-table contains / Tüm tabloda "içerir" (`SO-05`) | ≤ 1,000 ms | 387.6 ms | **496.6 ms** | 507.9 ms | PASS / GEÇTİ |
| Total count / Toplam kayıt sayısı (unfiltered) | ≤ 1,000 ms | 31.9 ms | **39.0 ms** | 40.6 ms | PASS / GEÇTİ |
| Total count / Toplam kayıt sayısı (`İSTANBUL`) | ≤ 1,000 ms | 104.2 ms | **125.5 ms** | 182.1 ms | PASS / GEÇTİ |

---

## 2. Client Render Time / İstemci Çizim (Render) Süresi

- **Test:** 100 rows × 20 columns initial mount (`web/src/components/data-grid/DataGrid.test.tsx`, React `Profiler`, Vitest + jsdom)
- **Target / Hedef:** ≤ 250 ms
- **Measured / Ölçülen:** **159.1 ms** peak commit (**196.5 ms** cumulative) — **PASS / GEÇTİ**

---

## 3. Streaming CSV Export (1,000,000 Rows) / 1M Satır Akış CSV Dışa Aktarma

- **Output / Çıktı:** 1,000,001 lines (header + 1,000,000 rows, 5 columns, UTF-8 BOM, `;` delimiter) — **63.4 MB**
- **Duration / Süre:** **1.46 s**
- **Memory / Bellek (RSS):** Constant before and after export (forward-only `NpgsqlDataReader` streaming; rows are never buffered in memory).

---

## 4. Turkish Search Verification / Türkçe Arama Doğrulaması

- `"İstanbul"` and `"istanbul"` return identical row counts (`66,588` rows).
- `"ISPARTA"` and `"ısparta"` return identical row counts (`67,092` rows); dotted `"isparta"` does not falsely match `"Isparta"`.
