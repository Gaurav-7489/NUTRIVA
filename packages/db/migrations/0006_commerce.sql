-- A cart belongs to whoever holds its token until a customer signs in and claims it.
create table commerce.carts (
  id uuid primary key,
  token_hash text not null unique,
  customer_id uuid references identity.users (id),
  status text not null default 'active' check (status in ('active', 'converted', 'merged')),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index carts_one_active_per_customer on commerce.carts (customer_id) where status = 'active';

create table commerce.cart_items (
  id uuid primary key,
  cart_id uuid not null references commerce.carts (id),
  offer_id uuid not null references supply.supplier_offers (id),
  quantity integer not null check (quantity between 1 and 999),
  -- The price shown when the item was added, used to point out later changes.
  seen_price_minor integer not null check (seen_price_minor > 0),
  added_at timestamptz not null default now(),
  unique (cart_id, offer_id)
);

-- Exactly what the customer was shown. `content` is never updated.
create table commerce.checkout_quotes (
  id uuid primary key,
  cart_id uuid not null references commerce.carts (id),
  cart_version integer not null,
  zone_id uuid not null references supply.delivery_zones (id),
  strategy text not null check (strategy in ('as_selected', 'cheapest', 'fastest', 'fewest_deliveries')),
  status text not null default 'open' check (status in ('open', 'accepted')),
  content jsonb not null,
  total_minor integer not null check (total_minor > 0),
  currency text not null default 'AED' check (currency = 'AED'),
  policy_version text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index quotes_cart on commerce.checkout_quotes (cart_id, created_at desc);

-- `quote_id` is unique, so one accepted quote can never become two orders.
create table commerce.orders (
  id uuid primary key,
  order_number text not null unique,
  customer_id uuid not null references identity.users (id),
  quote_id uuid unique references commerce.checkout_quotes (id),
  zone_id uuid not null references supply.delivery_zones (id),
  status text not null check (status in (
    'placed', 'in_progress', 'partially_delivered', 'delivered', 'completed', 'cancelled')),
  payment_status text not null check (payment_status in (
    'unpaid', 'pending', 'authorised', 'captured', 'failed', 'partially_refunded', 'refunded',
    'paid_demo', 'refund_due_demo')),
  currency text not null default 'AED' check (currency = 'AED'),
  items_minor integer not null check (items_minor > 0),
  delivery_minor integer not null check (delivery_minor >= 0),
  total_minor integer not null,
  included_tax_minor integer not null check (included_tax_minor >= 0),
  tax_rate_basis_points integer not null check (tax_rate_basis_points >= 0),
  terms_version text not null,
  policy_version text not null,
  is_simulated boolean not null,
  version integer not null default 1,
  placed_at timestamptz not null,
  updated_at timestamptz not null default now(),
  check (total_minor = items_minor + delivery_minor),
  -- Real and simulated payment states never mix.
  check (is_simulated = (payment_status in ('paid_demo', 'refund_due_demo')))
);
create index orders_customer on commerce.orders (customer_id, placed_at desc);
create index orders_recent on commerce.orders (placed_at desc);

create table commerce.supplier_orders (
  id uuid primary key,
  order_id uuid not null references commerce.orders (id),
  supplier_id uuid not null references supply.suppliers (id),
  lane text not null check (lane in ('ambient', 'chilled', 'frozen')),
  status text not null check (status in (
    'awaiting_acceptance', 'accepted', 'preparing', 'packed', 'dispatched', 'delivered',
    'completed', 'rejected', 'cancelled', 'delivery_failed')),
  status_reason text,
  items_minor integer not null check (items_minor > 0),
  delivery_minor integer not null check (delivery_minor >= 0),
  total_minor integer not null,
  promised_from date not null,
  promised_to date not null,
  accept_by timestamptz not null,
  version integer not null default 1,
  placed_at timestamptz not null,
  updated_at timestamptz not null default now(),
  unique (order_id, supplier_id, lane),
  check (total_minor = items_minor + delivery_minor),
  check (promised_to >= promised_from)
);
create index supplier_orders_supplier on commerce.supplier_orders (supplier_id, status, placed_at desc);
create index supplier_orders_waiting on commerce.supplier_orders (accept_by) where status = 'awaiting_acceptance';

-- Snapshots. Later changes to a product, price or supplier must not rewrite what was sold.
create table commerce.order_items (
  id uuid primary key,
  supplier_order_id uuid not null references commerce.supplier_orders (id),
  offer_id uuid not null references supply.supplier_offers (id),
  variant_id uuid not null references catalogue.product_variants (id),
  revision_id uuid not null references catalogue.product_revisions (id),
  quantity integer not null check (quantity > 0),
  unit_price_minor integer not null check (unit_price_minor > 0),
  line_total_minor integer not null,
  snapshot jsonb not null,
  check (line_total_minor = unit_price_minor * quantity)
);
create index order_items_supplier_order on commerce.order_items (supplier_order_id);
create index order_items_revision on commerce.order_items (revision_id);
call operations.make_append_only('commerce.order_items');

create table commerce.inventory_reservations (
  id uuid primary key,
  offer_id uuid not null references supply.supplier_offers (id),
  supplier_order_id uuid not null references commerce.supplier_orders (id),
  quantity integer not null check (quantity > 0),
  status text not null check (status in ('held', 'consumed', 'released')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (supplier_order_id, offer_id)
);
create index reservations_offer on commerce.inventory_reservations (offer_id) where status = 'held';

-- One row per dispatch attempt. A failed delivery can be sent again.
create table commerce.shipments (
  id uuid primary key,
  supplier_order_id uuid not null references commerce.supplier_orders (id),
  attempt integer not null check (attempt > 0),
  tracking_reference text not null,
  dispatch_temperature_celsius numeric(4, 1),
  dispatched_at timestamptz not null,
  delivered_at timestamptz,
  failed_at timestamptz,
  unique (supplier_order_id, attempt),
  check (delivered_at is null or failed_at is null)
);

create table commerce.order_events (
  -- The order in which things happened, even when two share a millisecond.
  sequence bigint generated always as identity unique,
  id uuid primary key,
  order_id uuid not null references commerce.orders (id),
  supplier_order_id uuid references commerce.supplier_orders (id),
  from_status text,
  to_status text not null,
  actor_kind text not null check (actor_kind in ('customer', 'supplier', 'staff', 'system')),
  actor_id uuid,
  reason text,
  occurred_at timestamptz not null
);
create index order_events_order on commerce.order_events (order_id, sequence);
call operations.make_append_only('commerce.order_events');

create table commerce.payment_attempts (
  id uuid primary key,
  order_id uuid not null references commerce.orders (id),
  provider text not null check (provider in ('simulated')),
  provider_reference text not null unique,
  amount_minor integer not null check (amount_minor > 0),
  currency text not null default 'AED' check (currency = 'AED'),
  created_at timestamptz not null default now()
);
create index payment_attempts_order on commerce.payment_attempts (order_id);

-- Money only ever moves by adding a row.
create table commerce.payment_events (
  id uuid primary key,
  order_id uuid not null references commerce.orders (id),
  supplier_order_id uuid references commerce.supplier_orders (id),
  kind text not null check (kind in ('simulated_payment', 'simulated_refund_due')),
  amount_minor integer not null check (amount_minor > 0),
  external_event_id text not null unique,
  occurred_at timestamptz not null
);
create index payment_events_order on commerce.payment_events (order_id);
call operations.make_append_only('commerce.payment_events');

-- Something a person has to sort out.
create table commerce.order_exceptions (
  id uuid primary key,
  order_id uuid not null references commerce.orders (id),
  supplier_order_id uuid not null references commerce.supplier_orders (id),
  kind text not null check (kind in ('supplier_rejected', 'cancelled', 'delivery_failed')),
  detail text,
  created_at timestamptz not null default now(),
  resolution text,
  resolved_by uuid references identity.users (id),
  resolved_at timestamptz
);
create unique index order_exceptions_open on commerce.order_exceptions (supplier_order_id, kind) where resolved_at is null;

-- Parent, children and lines must agree by the time the transaction commits.
create function commerce.check_order_totals() returns trigger
language plpgsql as $$
declare
  parent uuid;
begin
  if tg_table_name = 'orders' then
    parent := new.id;
  else
    parent := new.order_id;
  end if;
  if exists (
    select 1 from commerce.orders o
    cross join lateral (
      select sum(s.items_minor) as items, sum(s.delivery_minor) as delivery
      from commerce.supplier_orders s where s.order_id = o.id) children
    where o.id = parent
      and (o.items_minor is distinct from children.items or o.delivery_minor is distinct from children.delivery)
  ) then
    raise exception 'Order % does not equal the sum of its supplier orders', parent using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from commerce.supplier_orders s
    where s.order_id = parent and s.items_minor is distinct from (
      select sum(i.line_total_minor) from commerce.order_items i where i.supplier_order_id = s.id)
  ) then
    raise exception 'A supplier order of % does not equal the sum of its lines', parent using errcode = 'check_violation';
  end if;
  return null;
end;
$$;
create constraint trigger totals_agree after insert or update on commerce.orders
  deferrable initially deferred for each row execute function commerce.check_order_totals();
create constraint trigger totals_agree after insert or update on commerce.supplier_orders
  deferrable initially deferred for each row execute function commerce.check_order_totals();
