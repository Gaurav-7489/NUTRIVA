-- Invitations and public applications share this record, so one company has one pipeline entry.
create table supply.suppliers (
  id uuid primary key,
  organisation_id uuid not null unique references identity.organisations (id),
  slug text not null unique,
  legal_name text not null,
  trading_name text not null,
  summary text,
  contact_email text not null check (contact_email = lower(contact_email)),
  origin text not null check (origin in ('application', 'invitation')),
  status text not null check (status in (
    'documentation_pending', 'submitted', 'in_review', 'correction_required',
    'approved', 'active', 'suspended', 'rejected')),
  status_reason text,
  -- Temperature lanes this supplier is authorised to handle.
  lanes text[] not null default '{ambient}' check (
    cardinality(lanes) > 0 and lanes <@ array['ambient', 'chilled', 'frozen']),
  requested_categories text[] not null default '{}',
  is_simulated boolean not null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index suppliers_one_open_record on supply.suppliers (contact_email) where status <> 'rejected';
create index suppliers_status on supply.suppliers (status);

create table supply.supplier_documents (
  id uuid primary key,
  supplier_id uuid not null references supply.suppliers (id),
  kind text not null check (kind in (
    'trade_licence', 'food_registration', 'supplier_agreement', 'halal_certificate', 'cold_chain_validation')),
  status text not null check (status in ('missing', 'pending_review', 'approved', 'rejected')),
  reference text,
  expires_on date,
  reason text,
  reviewed_by uuid references identity.users (id),
  reviewed_at timestamptz,
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  unique (supplier_id, kind),
  check (status <> 'approved' or (reviewed_by is not null and reviewed_at is not null))
);

create table supply.delivery_zones (
  id uuid primary key,
  code text not null unique,
  name_en text not null,
  name_ar text not null,
  position integer not null,
  is_simulated boolean not null
);

-- How a supplier dispatches one temperature lane.
create table supply.fulfilment_profiles (
  id uuid primary key,
  supplier_id uuid not null references supply.suppliers (id),
  lane text not null check (lane in ('ambient', 'chilled', 'frozen')),
  cutoff_hour integer not null check (cutoff_hour between 0 and 23),
  closed_weekdays integer[] not null default '{}' check (
    closed_weekdays <@ array[0, 1, 2, 3, 4, 5, 6] and cardinality(closed_weekdays) < 7),
  lead_days_min integer not null check (lead_days_min >= 0),
  lead_days_max integer not null,
  is_approved boolean not null default false,
  version integer not null default 1,
  unique (supplier_id, lane),
  check (lead_days_max >= lead_days_min)
);

create table supply.delivery_coverage (
  profile_id uuid not null references supply.fulfilment_profiles (id),
  zone_id uuid not null references supply.delivery_zones (id),
  fee_minor integer not null check (fee_minor >= 0),
  free_over_minor integer check (free_over_minor > 0),
  minimum_order_minor integer not null default 0 check (minimum_order_minor >= 0),
  primary key (profile_id, zone_id)
);
create index delivery_coverage_zone on supply.delivery_coverage (zone_id);

-- Where a supplier's stock numbers come from. `secret_reference` names a secret, it never holds one.
create table supply.supplier_connections (
  supplier_id uuid primary key references supply.suppliers (id),
  kind text not null check (kind in ('manual', 'simulated_feed')),
  status text not null check (status in ('healthy', 'failing', 'paused')),
  secret_reference text,
  failure_count integer not null default 0 check (failure_count >= 0),
  last_error text,
  last_success_at timestamptz,
  next_sync_at timestamptz,
  updated_at timestamptz not null default now()
);

-- Concluded orders from before this database existed. Newer results are counted from real rows.
create table supply.supplier_performance_baselines (
  supplier_id uuid primary key references supply.suppliers (id),
  fulfilled integer not null check (fulfilled >= 0),
  failed integer not null check (failed >= 0),
  is_simulated boolean not null
);
