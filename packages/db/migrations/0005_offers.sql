-- One supplier's terms for one variant. Nutrition never lives here.
create table supply.supplier_offers (
  id uuid primary key,
  supplier_id uuid not null references supply.suppliers (id),
  variant_id uuid not null references catalogue.product_variants (id),
  sku text not null check (length(sku) between 1 and 60),
  unit_price_minor integer not null check (unit_price_minor > 0),
  currency text not null default 'AED' check (currency = 'AED'),
  min_quantity integer not null default 1 check (min_quantity > 0),
  max_quantity integer,
  status text not null check (status in ('active', 'paused', 'withdrawn')),
  price_valid_from timestamptz not null,
  price_valid_until timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (supplier_id, sku),
  unique (supplier_id, variant_id),
  check (max_quantity is null or max_quantity >= min_quantity),
  check (price_valid_until is null or price_valid_until > price_valid_from)
);
create index offers_variant on supply.supplier_offers (variant_id) where status = 'active';

-- The supplier's last word on quantity. `reserved` is what accepted orders have already claimed.
create table supply.stock_records (
  offer_id uuid primary key references supply.supplier_offers (id),
  on_hand integer not null check (on_hand >= 0),
  reserved integer not null default 0 check (reserved >= 0),
  source text not null check (source in ('manual', 'import', 'simulated_feed')),
  -- When the supplier's own system recorded the quantity. Freshness is measured from here.
  source_event_at timestamptz not null,
  external_event_id text,
  version integer not null default 1,
  updated_at timestamptz not null default now()
);

create table supply.stock_events (
  id uuid primary key,
  offer_id uuid not null references supply.supplier_offers (id),
  on_hand integer not null check (on_hand >= 0),
  source text not null check (source in ('manual', 'import', 'simulated_feed')),
  source_event_at timestamptz not null,
  external_event_id text,
  -- Late messages are kept for diagnosis but do not change the record above.
  outcome text not null check (outcome in ('applied', 'older_event')),
  received_at timestamptz not null default now(),
  unique (offer_id, external_event_id)
);
create index stock_events_offer on supply.stock_events (offer_id, received_at desc);
call operations.make_append_only('supply.stock_events');

create table supply.price_history (
  id uuid primary key,
  offer_id uuid not null references supply.supplier_offers (id),
  unit_price_minor integer not null check (unit_price_minor > 0),
  changed_by uuid references identity.users (id),
  changed_at timestamptz not null
);
create index price_history_offer on supply.price_history (offer_id, changed_at desc);
call operations.make_append_only('supply.price_history');
