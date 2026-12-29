-- Schema for the Data-Grid Orders demo (idempotent).
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Turkish alphabetical collation (ICU) used in ORDER BY col COLLATE tr_icu
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_collation WHERE collname = 'tr_icu') THEN
    CREATE COLLATION tr_icu (provider = icu, locale = 'tr-TR', deterministic = true);
  END IF;
END $$;

-- Turkish-aware lowercasing: maps I->ı and İ->i before lower() so İ/i and I/ı match accurately
CREATE OR REPLACE FUNCTION tr_lower(t text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT AS
$$ SELECT lower(replace(replace(t, 'I', 'ı'), 'İ', 'i')) $$;

CREATE TABLE IF NOT EXISTS customers (
  id    integer PRIMARY KEY,
  name  text NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id               bigint PRIMARY KEY,
  order_no         text        NOT NULL,
  channel_order_no text        NOT NULL,
  work_order_no    text        NULL,
  order_date       timestamptz NOT NULL,
  created_at       timestamptz NOT NULL,
  customer_id      integer     NOT NULL REFERENCES customers(id),
  customer_name    text        NOT NULL,
  channel          text        NOT NULL,
  carrier          text        NOT NULL,
  priority         text        NOT NULL,
  status           text        NOT NULL,
  line_count       integer     NOT NULL,
  quantity         integer     NOT NULL,
  progress_pct     integer     NOT NULL,
  progress_label   text        NOT NULL,
  cutoff_at        timestamptz NULL,
  order_type       text        NOT NULL,
  is_gift          boolean     NOT NULL DEFAULT false,
  note             text        NULL
);

CREATE TABLE IF NOT EXISTS grid_user_configs (
  user_id    text        NOT NULL,
  screen_key text        NOT NULL,
  config     jsonb       NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, screen_key)
);

CREATE TABLE IF NOT EXISTS grid_idempotency (
  key        text PRIMARY KEY,
  response   jsonb       NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
