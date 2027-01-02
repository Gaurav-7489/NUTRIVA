create table identity.users (
  id uuid primary key,
  display_name text not null check (length(display_name) between 1 and 120),
  email text unique check (email = lower(email)),
  phone text unique check (phone ~ '^\+[0-9]{8,15}$'),
  locale text not null default 'en' check (locale in ('en', 'ar')),
  is_simulated boolean not null,
  created_at timestamptz not null default now(),
  check (email is not null or phone is not null)
);

create table identity.staff_roles (
  user_id uuid not null references identity.users (id),
  role text not null check (role in ('reviewer', 'operations', 'support', 'finance', 'analyst', 'super_admin')),
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);

create table identity.organisations (
  id uuid primary key,
  name text not null,
  created_at timestamptz not null default now()
);

create table identity.memberships (
  user_id uuid not null references identity.users (id),
  organisation_id uuid not null references identity.organisations (id),
  role text not null check (role in ('owner', 'member')),
  created_at timestamptz not null default now(),
  primary key (user_id, organisation_id)
);
create index memberships_organisation on identity.memberships (organisation_id);

-- A session acts in exactly one capacity. Supplier sessions are pinned to one organisation, so the
-- tenant always comes from here and never from a request.
create table identity.sessions (
  id uuid primary key,
  user_id uuid not null references identity.users (id),
  token_hash text not null unique,
  actor_kind text not null check (actor_kind in ('customer', 'supplier', 'staff')),
  organisation_id uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  check ((actor_kind = 'supplier') = (organisation_id is not null)),
  foreign key (user_id, organisation_id) references identity.memberships (user_id, organisation_id)
);
create index sessions_user on identity.sessions (user_id);

-- Codes are stored hashed. The raw code is never written anywhere.
create table identity.otp_challenges (
  id uuid primary key,
  contact text not null,
  code_hash text not null,
  attempts integer not null default 0 check (attempts >= 0),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz
);
create index otp_challenges_contact on identity.otp_challenges (contact, created_at desc);
