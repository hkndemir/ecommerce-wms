# Performance Benchmark Results / Performans Ölçüm Sonuçları (1,000,000 Rows)

## Environment / Ortam
- **Dataset / Veri Seti:** 1,000,000 synthetic orders (`db/002_seed_orders.sql`) + 1,000,000 synthetic catalog products (`db/003_catalog_products.sql`)
- **Database / Veritabanı:** PostgreSQL 16 (`pg_trgm` GIN indexes + ICU `tr-TR` collation + `DESC NULLS LAST` / `ASC NULLS LAST, id DESC` composite B-tree indexes)
- **Backend:** ASP.NET Core (.NET 10, `Npgsql`, `REPEATABLE READ` deep-offset flip-sort + deferred join, 50k keyset batched bulk updates)
- **Methodology / Yöntem:** `scripts/perf_p95.py` — 1 warm-up + 20 consecutive runs per scenario (including hard ascending last-page jumps & 5/10-screen concurrent loads)

---

## 1. Server Response Times / Sunucu Cevap Süreleri (p50 / p95 / max)

| Operation / İşlem | Target (p95) / Hedef | p50 | p95 | max | Result / Durum |
|---|---:|---:|---:|---:|---|
| Initial load / İlk yükleme (`orders`, default `orderDate DESC NULLS LAST`) | ≤ 1,000 ms | 1.4 ms | **2.0 ms** | 2.3 ms | PASS / GEÇTİ |
| Page change / Sayfa geçişi (`orders`, page 2) | ≤ 500 ms | 1.3 ms | **1.9 ms** | 2.1 ms | PASS / GEÇTİ |
| Jump to last page / Son sayfaya atlama (`orderDate desc`, page 20,000) | ≤ 1,000 ms | 28.4 ms | **30.0 ms** | 31.9 ms | PASS / GEÇTİ |
| Jump to last page / Son sayfaya atlama (`customerName asc`, unindexed `tr_icu`) | ≤ 1,000 ms | 116.4 ms | **118.8 ms** | 119.0 ms | PASS / GEÇTİ |
| Jump to last page / Son sayfaya atlama (`quantity asc`, unindexed) | ≤ 1,000 ms | 103.4 ms | **104.4 ms** | 104.5 ms | PASS / GEÇTİ |
| Jump to last page / Son sayfaya atlama (`status asc`, `tr_icu`) | ≤ 1,000 ms | 116.1 ms | **117.6 ms** | 118.2 ms | PASS / GEÇTİ |
| Jump to last page / Son sayfaya atlama (`catalog-products`, `unitPrice asc`) | ≤ 1,000 ms | 89.9 ms | **92.2 ms** | 95.0 ms | PASS / GEÇTİ |
| Sort / Sıralama (`customerName asc`, Turkish `tr_icu`) | ≤ 1,000 ms | 222.7 ms | **232.9 ms** | 250.0 ms | PASS / GEÇTİ |
| Sort / Sıralama (`status asc`, Turkish `tr_icu`) | ≤ 1,000 ms | 234.7 ms | **238.0 ms** | 249.1 ms | PASS / GEÇTİ |
| Column filter / Kolon filtresi (`status = Bekliyor`) | ≤ 1,000 ms | 1.2 ms | **1.8 ms** | 1.8 ms | PASS / GEÇTİ |
| Sparse int filter / Kayıt bulmayan tam sayı filtresi (`quantity > 999`) | ≤ 1,000 ms | 62.2 ms | **64.2 ms** | 70.5 ms | PASS / GEÇTİ |
| Sparse int filter / Noktalı binlik filtresi (`stockQty >= 1.250`) | ≤ 1,000 ms | 49.0 ms | **53.3 ms** | 73.9 ms | PASS / GEÇTİ |
| Decimal comma filter / Virgüllü sayı filtresi (`unitPrice <= 100,50`) | ≤ 1,000 ms | 2.1 ms | **2.7 ms** | 3.9 ms | PASS / GEÇTİ |
| Full-table contains / Tüm tabloda "içerir" (`istanbul`) | ≤ 1,000 ms | 2.1 ms | **2.3 ms** | 2.4 ms | PASS / GEÇTİ |
| Full-table contains / Tüm tabloda "içerir" (`SO-05`) | ≤ 1,000 ms | 526.4 ms | **533.6 ms** | 533.7 ms | PASS / GEÇTİ |
| Total count / Toplam kayıt sayısı (unfiltered) | ≤ 1,000 ms | 19.3 ms | **20.5 ms** | 20.8 ms | PASS / GEÇTİ |
| Total count / Toplam kayıt sayısı (`İSTANBUL`) | ≤ 1,000 ms | 97.3 ms | **108.5 ms** | 108.9 ms | PASS / GEÇTİ |
| Row detail / Satır detayı (`GET /api/grids/orders/{id}/detail`) | ≤ 500 ms | 0.8 ms | **1.3 ms** | 2.0 ms | PASS / GEÇTİ |

---

## 2. Concurrent Screen Load / Eşzamanlı Ekran Yükü (`orders`, default sort)

Because `ix_orders_order_date` is aligned to `(order_date DESC NULLS LAST, id DESC)`, initial loads perform an index scan instead of a 1M-row sequential scan:

| Concurrency / Eşzamanlı Ekran | p50 | p95 | max |
|---|---:|---:|---:|
| 5 concurrent screens | 2.4 ms | **7.7 ms** | 7.7 ms |
| 10 concurrent screens | 3.2 ms | **6.9 ms** | 6.9 ms |

---

## 3. Client Render Time / İstemci Çizim (Render) Süresi

- **Test:** 100 rows × 20 columns initial mount (`web/src/components/data-grid/DataGrid.test.tsx`, React `Profiler`, Vitest + jsdom)
- **Target / Hedef:** ≤ 250 ms
- **Measured / Ölçülen:** **~88–115 ms** peak commit — **PASS / GEÇTİ**

---

## 4. Streaming CSV Export (1,000,000 Rows) / 1M Satır Akış CSV Dışa Aktarma

- **Output / Çıktı:** 1,000,001 lines (header + 1,000,000 rows, UTF-8 BOM, `;` delimiter, `Europe/Istanbul` timestamps matching grid display)
- **Duration / Süre:** **1.46 s**
- **Memory / Bellek (RSS):** Constant before and after export (forward-only `NpgsqlDataReader` streaming; rows are never buffered in memory).

---

## 5. Turkish Search & Collation Verification / Türkçe Arama ve Sıralama Doğrulaması

- `"İstanbul"` and `"istanbul"` return identical row counts (`66,588` rows).
- `"ISPARTA"` and `"ısparta"` return identical row counts (`67,092` rows); dotted `"isparta"` does not falsely match `"Isparta"`.
- Both `Text` and `List` columns use `COLLATE tr_icu` (`"İptal"` sorts before `"Yüklendi"`).
