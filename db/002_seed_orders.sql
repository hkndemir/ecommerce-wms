-- Generates 1,000,000 synthetic order records.
-- Usage: psql -d ecommerce_wms -v rows=1000000 -f db/002_seed_orders.sql
-- Re-running truncates and deterministically regenerates the dataset via setseed().
\if :{?rows}
\else
\set rows 1000000
\endif

BEGIN;
SELECT setseed(0.42);
TRUNCATE orders, customers;

-- 5,000 customers including Turkish characters (İ, ı, ş, ğ, ç, ö, ü)
INSERT INTO customers (id, name)
SELECT g,
  (ARRAY['İstanbul','Isparta','Ankara','İzmir','Işık','Çağlar','Şahin','Öztürk','Ümit','Güneş','Ağrı','Bursa','Iğdır','İnci','Kaya'])[1 + (g % 15)]
  || ' ' ||
  (ARRAY['Ticaret','Market','Lojistik','Tekstil','Elektronik','Gıda','İnşaat','Yapı','Mobilya','Kozmetik'])[1 + ((g / 15) % 10)]
  || ' #' || g
FROM generate_series(1, 5000) g;

INSERT INTO orders
SELECT
  g AS id,
  'SO-' || lpad(g::text, 7, '0') AS order_no,
  (ARRAY['TY-','HB-','SH-','AMZ-','N11-','WEB-'])[1 + (g % 6)] || (1000000000 + (random()*8999999999)::bigint)::text AS channel_order_no,
  CASE WHEN random() < 0.65 THEN 'WO-' || lpad((g/2)::text, 7, '0') END AS work_order_no,
  ts AS order_date,
  ts + interval '2 minutes' AS created_at,
  c.id,
  c.name,
  (ARRAY['Trendyol','Hepsiburada','Shopify','Amazon','n11','Web mağaza'])[1 + (g % 6)] AS channel,
  (ARRAY['Yurtiçi Kargo','Sürat Kargo','HepsiJet','MNG Kargo','Aras Kargo'])[1 + ((g / 7) % 5)] AS carrier,
  CASE WHEN r < 0.08 THEN 'Yüksek' WHEN r < 0.18 THEN 'Düşük' ELSE 'Normal' END AS priority,
  st AS status,
  lc AS line_count,
  lc + (random()*4)::int AS quantity,
  CASE st WHEN 'Bekliyor' THEN 0 WHEN 'İptal' THEN 0 WHEN 'Stok yetersiz' THEN 33 WHEN 'İşlemde' THEN 50
          WHEN 'Paketlendi' THEN 100 WHEN 'Sevke hazır' THEN 100 WHEN 'Yüklendi' THEN 100 ELSE 100 END AS progress_pct,
  CASE st WHEN 'Bekliyor' THEN 'Başlamadı' WHEN 'İptal' THEN 'Başlamadı' WHEN 'Stok yetersiz' THEN 'Toplandı %33'
          WHEN 'İşlemde' THEN 'Toplandı %50' WHEN 'Paketlendi' THEN 'Paketlendi %100'
          WHEN 'Sevke hazır' THEN 'Paketlendi %100' WHEN 'Yüklendi' THEN 'Yüklendi %100' ELSE 'Sevk edildi %100' END AS progress_label,
  CASE WHEN random() < 0.95 THEN date_trunc('hour', ts) + interval '4 hours' END AS cutoff_at,
  CASE WHEN g % 9 = 0 THEN 'B2B' ELSE 'B2C' END AS order_type,
  random() < 0.05 AS is_gift,
  CASE WHEN random() < 0.1 THEN 'Müşteri notu ' || g END AS note
FROM (
  SELECT g,
         now() - (random() * interval '365 days') AS ts,
         random() AS r,
         1 + (random()*5)::int AS lc,
         1 + (random()*4999)::int AS cid,
         (ARRAY['Bekliyor','Bekliyor','Tahsis edildi','İşlemde','Stok yetersiz','Paketlendi','Sevke hazır','Yüklendi','Sevk edildi','İptal'])[1 + (random()*9)::int] AS st
  FROM generate_series(1, :rows) g
) s
JOIN customers c ON c.id = s.cid;

COMMIT;

-- Build indexes after bulk load for faster creation.
-- Sorting and pagination indexes match GridQueryBuilder's exact NULLS LAST + id DESC tie-breaker:
DROP INDEX IF EXISTS ix_orders_order_date;
CREATE INDEX ix_orders_order_date   ON orders (order_date DESC NULLS LAST, id DESC);
DROP INDEX IF EXISTS ix_orders_created_at;
CREATE INDEX ix_orders_created_at   ON orders (created_at DESC NULLS LAST, id DESC);
DROP INDEX IF EXISTS ix_orders_status;
CREATE INDEX ix_orders_status       ON orders (status, order_date DESC NULLS LAST, id DESC);
CREATE INDEX IF NOT EXISTS ix_orders_channel      ON orders (channel);
CREATE INDEX IF NOT EXISTS ix_orders_carrier      ON orders (carrier);
CREATE INDEX IF NOT EXISTS ix_orders_customer_id  ON orders (customer_id);
DROP INDEX IF EXISTS ix_orders_order_no;
CREATE INDEX ix_orders_order_no     ON orders (order_no COLLATE tr_icu ASC NULLS LAST, id DESC);
DROP INDEX IF EXISTS ix_orders_cutoff;
CREATE INDEX ix_orders_cutoff       ON orders (cutoff_at ASC NULLS LAST, id DESC);
-- Trigram GIN indexes for Turkish case-insensitive "contains" search:
CREATE INDEX IF NOT EXISTS ix_orders_order_no_trgm  ON orders USING gin (tr_lower(order_no) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_orders_chan_no_trgm   ON orders USING gin (tr_lower(channel_order_no) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_orders_work_no_trgm   ON orders USING gin (tr_lower(work_order_no) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_orders_cust_trgm      ON orders USING gin (tr_lower(customer_name) gin_trgm_ops);
ANALYZE orders;
