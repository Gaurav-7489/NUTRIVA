-- Schemas follow the modules of the backend. Nothing lives in `public`.
create schema identity;
create schema supply;
create schema catalogue;
create schema commerce;
create schema operations;

-- One row that says what kind of environment this database belongs to. Seeding, resetting and
-- truncating all check it, so pointing a demo tool at another database fails safely.
create table operations.environment (
  singleton boolean primary key default true check (singleton),
  mode text not null check (mode in ('demo', 'development', 'staging', 'production')),
  fixture_version text,
  seeded_at timestamptz,
  created_at timestamptz not null default now()
);

create function operations.refuse_change() returns trigger
language plpgsql as $$
begin
  raise exception '%.% is append-only', tg_table_schema, tg_table_name using errcode = 'restrict_violation';
end;
$$;

create function operations.refuse_truncate_outside_demo() returns trigger
language plpgsql as $$
begin
  if not exists (select 1 from operations.environment where mode = 'demo') then
    raise exception '%.% can only be cleared in demo mode', tg_table_schema, tg_table_name
      using errcode = 'restrict_violation';
  end if;
  return null;
end;
$$;

-- Makes a table a ledger: rows are added, never edited or removed.
create procedure operations.make_append_only(target regclass)
language plpgsql as $$
begin
  execute format(
    'create trigger append_only before update or delete on %s
       for each row execute function operations.refuse_change()', target);
  execute format(
    'create trigger truncate_guard before truncate on %s
       for each statement execute function operations.refuse_truncate_outside_demo()', target);
end;
$$;
