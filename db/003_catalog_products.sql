-- Second demo screen: Product Catalog (1,000,000 synthetic rows).
-- Usage: psql -d ecommerce_wms -v rows=1000000 -f db/003_catalog_products.sql
\if :{?rows}
\else
\set rows 1000000
\endif

CREATE TABLE IF NOT EXISTS catalog_products (
  id              bigint PRIMARY KEY,
  sku             text           NOT NULL,
  barcode         text           NOT NULL,
  name            text           NOT NULL,
  brand           text           NOT NULL,
  category        text           NOT NULL,
  unit_price      numeric(12,2)  NOT NULL,
  stock_qty       integer        NOT NULL,
  min_stock       integer        NOT NULL,
  stock_status    text           NOT NULL,
  is_active       boolean        NOT NULL DEFAULT true,
  updated_at      timestamptz    NOT NULL
);

BEGIN;
SELECT setseed(0.73);
TRUNCATE catalog_products;

INSERT INTO catalog_products
SELECT
  g AS id,
  (ARRAY['ELK','AKS','EVY','GDA','TKS','KZM','MBL','SPR'])[1 + (g % 8)] || '-' || lpad(g::text, 7, '0') AS sku,
  '869' || lpad((1000000000 + g)::text, 10, '0') AS barcode,
  (ARRAY['Kablosuz','Akıllı','Mekanik','Taşınabilir','Profesyonel','İnce','Işıklı','Ergonomik','İstanbul Serisi','Isparta Dokuma'])[1 + (g % 10)]
    || ' ' ||
  (ARRAY['Kulaklık','Klavye','Şarj Kablosu','Termos','Web Kamerası','Monitör Standı','Güç Kaynağı','Masa Lambası','Sırt Çantası','Hoparlör'])[1 + ((g / 10) % 10)]
    || ' #' || g AS name,
  (ARRAY['TechPro','NovaLine','AnadoluTech','İzmirLabs','KuzeyGear','EgeHome','MarmaraStyle','AtlasPro'])[1 + ((g / 7) % 8)] AS brand,
  (ARRAY['Elektronik','Aksesuar','Ev & Yaşam','Ofis','Oyuncu','Ses & Görüntü','Aydınlatma','Giyilebilir'])[1 + (g % 8)] AS category,
  round((49.90 + (random() * 9950))::numeric, 2) AS unit_price,
  sq AS stock_qty,
  ms AS min_stock,
  CASE WHEN sq = 0 THEN 'Tükendi' WHEN sq < ms THEN 'Kritik' ELSE 'Yeterli' END AS stock_status,
  (g % 12 <> 0) AS is_active,
  now() - (random() * interval '180 days') AS updated_at
FROM (
  SELECT g,
         CASE WHEN random() < 0.08 THEN 0 ELSE (random() * 250)::int END AS sq,
         10 + (random() * 40)::int AS ms
  FROM generate_series(1, :rows) g
) s;

COMMIT;

DROP INDEX IF EXISTS ix_catprod_updated;
CREATE INDEX ix_catprod_updated   ON catalog_products (updated_at DESC NULLS LAST, id DESC);
CREATE INDEX IF NOT EXISTS ix_catprod_category  ON catalog_products (category);
DROP INDEX IF EXISTS ix_catprod_status;
CREATE INDEX ix_catprod_status    ON catalog_products (stock_status, updated_at DESC NULLS LAST, id DESC);
CREATE INDEX IF NOT EXISTS ix_catprod_sku_trgm  ON catalog_products USING gin (tr_lower(sku) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_catprod_name_trgm ON catalog_products USING gin (tr_lower(name) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_catprod_bar_trgm  ON catalog_products USING gin (tr_lower(barcode) gin_trgm_ops);
ANALYZE catalog_products;
