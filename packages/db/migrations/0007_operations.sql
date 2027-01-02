-- The stored answer to a request that must not run twice.
create table operations.idempotency_keys (
  scope text not null,
  key text not null check (length(key) between 8 and 200),
  request_hash text not null,
  response jsonb,
  created_at timestamptz not null default now(),
  primary key (scope, key)
);

-- Events are written in the same transaction as the change they describe.
create table operations.outbox_events (
  sequence bigint generated always as identity primary key,
  id uuid not null unique,
  event_type text not null,
  aggregate_id uuid not null,
  aggregate_version integer not null,
  tenant_id uuid references identity.organisations (id),
  request_id text not null,
  payload jsonb not null,
  occurred_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'processed', 'dead')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null,
  last_error text
);
create index outbox_pending on operations.outbox_events (next_attempt_at, sequence) where status = 'pending';

create table operations.jobs (
  id uuid primary key,
  kind text not null check (kind in ('extract_label', 'sync_supplier_stock', 'deliver_message')),
  -- Two requests for the same work become one job.
  dedupe_key text not null unique,
  payload jsonb not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'dead')),
  attempts integer not null default 0,
  max_attempts integer not null default 5 check (max_attempts > 0),
  run_at timestamptz not null,
  lease_until timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index jobs_due on operations.jobs (run_at) where status in ('queued', 'running');

-- The in-app inbox. Exactly one recipient kind per row.
create table operations.notifications (
  id uuid primary key,
  event_id uuid not null,
  template text not null,
  parameters jsonb not null,
  category text not null check (category in ('transactional', 'marketing')),
  user_id uuid references identity.users (id),
  organisation_id uuid references identity.organisations (id),
  staff_permission text,
  created_at timestamptz not null,
  read_at timestamptz,
  check (num_nonnulls(user_id, organisation_id, staff_permission) = 1)
);
-- A retried event cannot notify the same recipient twice.
create unique index notifications_once on operations.notifications (
  event_id, template, coalesce(user_id::text, organisation_id::text, staff_permission));
create index notifications_user on operations.notifications (user_id, created_at desc);
create index notifications_organisation on operations.notifications (organisation_id, created_at desc);

-- What each outside channel did. In demo mode the outcome is `simulated` and nothing leaves.
create table operations.notification_attempts (
  id uuid primary key,
  notification_id uuid not null references operations.notifications (id),
  channel text not null check (channel in ('email', 'whatsapp', 'web_push')),
  outcome text not null check (outcome in ('simulated', 'sent', 'failed', 'no_permission')),
  attempted_at timestamptz not null,
  unique (notification_id, channel)
);

create table operations.notification_preferences (
  user_id uuid not null references identity.users (id),
  channel text not null check (channel in ('email', 'whatsapp', 'web_push')),
  category text not null check (category in ('transactional', 'marketing')),
  is_enabled boolean not null,
  changed_at timestamptz not null,
  primary key (user_id, channel, category)
);

create table operations.audit_logs (
  id uuid primary key,
  occurred_at timestamptz not null,
  request_id text not null,
  actor_kind text not null check (actor_kind in ('guest', 'customer', 'supplier', 'staff', 'system')),
  actor_id uuid,
  organisation_id uuid references identity.organisations (id),
  action text not null,
  entity_type text not null,
  entity_id uuid not null,
  reason text,
  before jsonb,
  after jsonb
);
create index audit_entity on operations.audit_logs (entity_type, entity_id, occurred_at desc);
create index audit_recent on operations.audit_logs (occurred_at desc);
call operations.make_append_only('operations.audit_logs');

-- A conversation is remembered as typed filters. What the person wrote is not stored.
create table operations.search_contexts (
  id uuid primary key,
  intent jsonb not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

-- Aggregate demand. Deliberately has no column for a user, session or raw query.
create table operations.search_events (
  id uuid primary key,
  occurred_at timestamptz not null,
  locale text not null check (locale in ('en', 'ar')),
  terms text[] not null,
  categories text[] not null,
  zone_id uuid references supply.delivery_zones (id),
  result_count integer not null check (result_count >= 0)
);
create index search_events_recent on operations.search_events (occurred_at desc);

create table operations.product_requests (
  id uuid primary key,
  reference text not null unique,
  wanted text not null check (length(wanted) between 2 and 200),
  category_code text,
  zone_id uuid references supply.delivery_zones (id),
  locale text not null check (locale in ('en', 'ar')),
  status text not null default 'new' check (status in ('new', 'reviewed', 'resolved')),
  created_at timestamptz not null default now()
);

create table operations.business_enquiries (
  id uuid primary key,
  reference text not null unique,
  organisation_name text not null,
  contact_email text not null check (contact_email = lower(contact_email)),
  interest text not null,
  monthly_quantity integer check (monthly_quantity > 0),
  zone_id uuid references supply.delivery_zones (id),
  consented_at timestamptz not null,
  status text not null default 'new' check (status in ('new', 'reviewed', 'resolved')),
  created_at timestamptz not null default now()
);
