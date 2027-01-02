create table catalogue.categories (
  id uuid primary key,
  code text not null unique check (code in (
    'meat-poultry', 'seafood', 'dairy', 'plant-protein', 'beverages', 'snacks',
    'bakery', 'breakfast', 'ready-meals', 'ingredients', 'supplements')),
  parent_id uuid references catalogue.categories (id),
  name_en text not null,
  name_ar text not null,
  position integer not null,
  -- Two separate switches: a category can be shown long before it may be sold.
  is_visible boolean not null default false,
  is_purchasable boolean not null default false,
  check (is_visible or not is_purchasable)
);

create table catalogue.category_rule_versions (
  id uuid primary key,
  category_id uuid not null references catalogue.categories (id),
  version integer not null check (version > 0),
  status text not null check (status in ('draft', 'approved', 'retired')),
  required_nutrients text[] not null check (
    required_nutrients <@ array['protein', 'energy', 'fat', 'saturated_fat', 'carbohydrate', 'sugars', 'fibre', 'salt']),
  min_protein_per_hundred numeric(6, 2) check (min_protein_per_hundred >= 0),
  permitted_storage text[] not null check (permitted_storage <@ array['ambient', 'chilled', 'frozen']),
  registration_required boolean not null default false,
  note text not null,
  created_at timestamptz not null default now(),
  unique (category_id, version)
);
create unique index category_rules_one_approved on catalogue.category_rule_versions (category_id) where status = 'approved';

create table catalogue.brands (
  id uuid primary key,
  slug text not null unique,
  name_en text not null unique,
  name_ar text not null,
  is_simulated boolean not null
);

-- The family a shopper recognises. Flavours and pack sizes are its variants.
create table catalogue.products (
  id uuid primary key,
  brand_id uuid not null references catalogue.brands (id),
  category_id uuid not null references catalogue.categories (id),
  name_en text not null,
  created_by_supplier_id uuid references supply.suppliers (id),
  created_at timestamptz not null default now()
);
create index products_category on catalogue.products (category_id);
create index products_brand on catalogue.products (brand_id, name_en);

create table catalogue.product_variants (
  id uuid primary key,
  product_id uuid not null references catalogue.products (id),
  slug text not null unique,
  gtin text check (gtin ~ '^([0-9]{8}|[0-9]{12,14})$'),
  option_en text not null default '',
  option_ar text not null default '',
  pack_quantity numeric(10, 2) not null check (pack_quantity > 0),
  pack_unit text not null check (pack_unit in ('g', 'ml')),
  status text not null default 'unpublished' check (status in ('unpublished', 'published', 'suspended', 'archived')),
  published_revision_id uuid,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'published' or published_revision_id is not null)
);
-- Suppliers may propose the same product without learning about each other. Only one can be live.
create unique index variants_one_live_gtin on catalogue.product_variants (gtin) where status = 'published';
create unique index variants_one_live_size on catalogue.product_variants (product_id, option_en, pack_quantity, pack_unit)
  where status = 'published';
create index variants_published on catalogue.product_variants (status) where status = 'published';

create table catalogue.product_evidence (
  id uuid primary key,
  supplier_id uuid not null references supply.suppliers (id),
  kind text not null check (kind in ('nutrition_label', 'pack_photo', 'specification_sheet', 'registration', 'certificate')),
  file_name text not null,
  media_type text not null,
  byte_size integer not null check (byte_size > 0),
  checksum text not null check (checksum ~ '^[0-9a-f]{64}$'),
  -- A key in private storage, never a public address.
  storage_key text not null,
  is_simulated boolean not null,
  created_at timestamptz not null default now()
);
create index evidence_supplier on catalogue.product_evidence (supplier_id);

create table catalogue.extraction_jobs (
  id uuid primary key,
  supplier_id uuid not null references supply.suppliers (id),
  evidence_id uuid not null references catalogue.product_evidence (id),
  status text not null check (status in ('queued', 'running', 'succeeded', 'failed')),
  reader text,
  result jsonb,
  error_code text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  check ((status = 'succeeded') = (result is not null))
);
create index extraction_jobs_supplier on catalogue.extraction_jobs (supplier_id, created_at desc);

-- Everything a label says about a variant. Once approved a revision never changes: a correction is
-- a new revision, and the previous one stays live until the new one is published.
create table catalogue.product_revisions (
  id uuid primary key,
  variant_id uuid not null references catalogue.product_variants (id),
  revision_no integer not null check (revision_no > 0),
  supplier_id uuid not null references supply.suppliers (id),
  status text not null check (status in (
    'draft', 'submitted', 'in_review', 'correction_required', 'resubmitted',
    'rejected', 'approved', 'published', 'suspended', 'archived')),
  source text not null check (source in ('manual', 'extraction', 'import')),
  extraction_job_id uuid references catalogue.extraction_jobs (id),
  name_en text not null,
  name_ar text,
  summary_en text,
  summary_ar text,
  storage_class text not null check (storage_class in ('ambient', 'chilled', 'frozen')),
  serving_size numeric(10, 2) check (serving_size > 0),
  serving_unit text check (serving_unit in ('g', 'ml')),
  servings_per_pack numeric(8, 2) check (servings_per_pack > 0),
  ingredient_status text not null default 'unverified' check (ingredient_status in ('unverified', 'verified', 'rejected')),
  allergen_status text not null default 'unverified' check (allergen_status in ('unverified', 'verified', 'rejected')),
  reviewer_id uuid references identity.users (id),
  submitted_at timestamptz,
  published_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (variant_id, revision_no),
  unique (variant_id, id),
  check ((serving_size is null) = (serving_unit is null))
);
create unique index revisions_one_published on catalogue.product_revisions (variant_id) where status = 'published';
create unique index revisions_one_in_progress on catalogue.product_revisions (variant_id, supplier_id)
  where status in ('draft', 'submitted', 'in_review', 'correction_required', 'resubmitted', 'approved');
create index revisions_queue on catalogue.product_revisions (status, submitted_at);
create index revisions_supplier on catalogue.product_revisions (supplier_id, updated_at desc);

-- The published revision must belong to this very variant.
alter table catalogue.product_variants
  add foreign key (id, published_revision_id) references catalogue.product_revisions (variant_id, id);

create table catalogue.revision_evidence (
  revision_id uuid not null references catalogue.product_revisions (id) on delete cascade,
  evidence_id uuid not null references catalogue.product_evidence (id),
  primary key (revision_id, evidence_id)
);

-- `value` is null when the label does not state the nutrient. It is never stored as zero.
create table catalogue.nutrition_facts (
  revision_id uuid not null references catalogue.product_revisions (id) on delete cascade,
  nutrient text not null check (nutrient in (
    'protein', 'energy', 'fat', 'saturated_fat', 'carbohydrate', 'sugars', 'fibre', 'salt')),
  value numeric(10, 2) check (value >= 0),
  unit text not null check (unit in ('g', 'kcal')),
  basis text not null check (basis in ('per_serving', 'per_100g', 'per_100ml')),
  status text not null default 'unverified' check (status in ('unverified', 'verified', 'rejected')),
  -- How sure the label reader was. This is not proof and never makes a fact public.
  confidence numeric(4, 3) check (confidence between 0 and 1),
  evidence_id uuid references catalogue.product_evidence (id),
  verified_by uuid references identity.users (id),
  verified_at timestamptz,
  primary key (revision_id, nutrient),
  check ((nutrient = 'energy') = (unit = 'kcal')),
  check (status <> 'verified' or (
    value is not null and evidence_id is not null and verified_by is not null and verified_at is not null))
);

create table catalogue.ingredients (
  id uuid primary key,
  code text not null unique,
  name_en text not null,
  name_ar text not null
);

-- `ingredient_id` is null when the printed words match nothing in the controlled list.
create table catalogue.revision_ingredients (
  revision_id uuid not null references catalogue.product_revisions (id) on delete cascade,
  position integer not null check (position > 0),
  label_text text not null,
  ingredient_id uuid references catalogue.ingredients (id),
  primary key (revision_id, position)
);

-- Only what the label declares. A missing row means "not declared", never "free from".
create table catalogue.revision_allergens (
  revision_id uuid not null references catalogue.product_revisions (id) on delete cascade,
  allergen text not null check (allergen in (
    'milk', 'egg', 'gluten', 'soy', 'peanut', 'tree_nut', 'sesame', 'fish',
    'crustacean', 'mollusc', 'mustard', 'celery', 'lupin', 'sulphite')),
  declaration text not null check (declaration in ('contains', 'may_contain', 'unknown')),
  primary key (revision_id, allergen)
);

create table catalogue.product_claims (
  revision_id uuid not null references catalogue.product_revisions (id) on delete cascade,
  kind text not null check (kind in ('diet', 'nutrition', 'certification')),
  code text not null,
  status text not null default 'proposed' check (status in ('proposed', 'verified', 'rejected')),
  decided_by uuid references identity.users (id),
  decided_at timestamptz,
  primary key (revision_id, kind, code),
  check (kind <> 'diet' or code in ('vegetarian', 'vegan', 'halal')),
  check (status = 'proposed' or (decided_by is not null and decided_at is not null))
);

create table catalogue.review_decisions (
  -- The order in which they were made, even when two share a millisecond.
  sequence bigint generated always as identity unique,
  id uuid primary key,
  revision_id uuid not null references catalogue.product_revisions (id),
  outcome text not null check (outcome in (
    'in_review', 'correction_required', 'rejected', 'approved', 'published', 'suspended', 'archived')),
  note text,
  field_notes jsonb not null default '{}',
  decided_by uuid references identity.users (id),
  decided_at timestamptz not null
);
create index review_decisions_revision on catalogue.review_decisions (revision_id, sequence);
call operations.make_append_only('catalogue.review_decisions');

-- Search words for the published revision, folded by the same function that folds queries.
create table catalogue.search_documents (
  variant_id uuid primary key references catalogue.product_variants (id),
  content text not null,
  document tsvector generated always as (to_tsvector('simple', content)) stored
);
create index search_documents_words on catalogue.search_documents using gin (document);

-- Revision content is locked from approval onwards.
create function catalogue.is_locked(revision uuid) returns boolean
language sql stable as $$
  select status in ('approved', 'published', 'suspended', 'archived', 'rejected')
  from catalogue.product_revisions where id = revision;
$$;

create function catalogue.refuse_locked_content() returns trigger
language plpgsql as $$
declare
  revision uuid := case when tg_op = 'DELETE' then old.revision_id else new.revision_id end;
begin
  if catalogue.is_locked(revision) then
    raise exception 'Revision % is locked. Create a new revision instead.', revision using errcode = 'restrict_violation';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger locked before insert or update or delete on catalogue.nutrition_facts
  for each row execute function catalogue.refuse_locked_content();
create trigger locked before insert or update or delete on catalogue.revision_ingredients
  for each row execute function catalogue.refuse_locked_content();
create trigger locked before insert or update or delete on catalogue.revision_allergens
  for each row execute function catalogue.refuse_locked_content();
create trigger locked before insert or update or delete on catalogue.product_claims
  for each row execute function catalogue.refuse_locked_content();
create trigger locked before insert or update or delete on catalogue.revision_evidence
  for each row execute function catalogue.refuse_locked_content();

create function catalogue.guard_revision() returns trigger
language plpgsql as $$
begin
  if old.status in ('approved', 'published', 'suspended', 'archived', 'rejected') and (
    (new.variant_id, new.revision_no, new.supplier_id, new.source, new.name_en, new.storage_class,
     new.ingredient_status, new.allergen_status)
      is distinct from
    (old.variant_id, old.revision_no, old.supplier_id, old.source, old.name_en, old.storage_class,
     old.ingredient_status, old.allergen_status)
    or (new.name_ar, new.summary_en, new.summary_ar, new.serving_size, new.serving_unit, new.servings_per_pack)
      is distinct from
    (old.name_ar, old.summary_en, old.summary_ar, old.serving_size, old.serving_unit, old.servings_per_pack)
  ) then
    raise exception 'Revision % is locked. Create a new revision instead.', old.id using errcode = 'restrict_violation';
  end if;

  -- The last line of defence. The application checks far more, but nothing reaches shoppers
  -- without an approval and verified protein, ingredients and allergens.
  if new.status = 'published' and old.status <> 'published' then
    if old.status <> 'approved' then
      raise exception 'Revision % was not approved', old.id using errcode = 'check_violation';
    end if;
    if new.ingredient_status <> 'verified' or new.allergen_status <> 'verified' or not exists (
      select 1 from catalogue.nutrition_facts
      where revision_id = new.id and nutrient = 'protein' and status = 'verified'
    ) then
      raise exception 'Revision % has unverified facts', old.id using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;
create trigger guard before update on catalogue.product_revisions
  for each row execute function catalogue.guard_revision();

create function catalogue.refuse_published_insert() returns trigger
language plpgsql as $$
begin
  raise exception 'A revision starts before approval, not as %', new.status using errcode = 'check_violation';
end;
$$;
create trigger starts_unapproved before insert on catalogue.product_revisions
  for each row when (new.status not in ('draft', 'submitted', 'in_review'))
  execute function catalogue.refuse_published_insert();

-- A live product always shows its own published label. Checked when a transaction commits, because
-- publishing and suspending change the label and the product one after the other.
create function catalogue.check_live_label() returns trigger
language plpgsql as $$
declare
  variant uuid;
begin
  if tg_table_name = 'product_variants' then
    variant := new.id;
  else
    variant := new.variant_id;
  end if;
  if exists (
    select 1 from catalogue.product_variants v
    left join catalogue.product_revisions r on r.id = v.published_revision_id and r.variant_id = v.id
    where v.id = variant and v.status = 'published' and r.status is distinct from 'published'
  ) then
    raise exception 'Variant % is live without a published label', variant using errcode = 'check_violation';
  end if;
  return null;
end;
$$;
create constraint trigger live_label after insert or update on catalogue.product_variants
  deferrable initially deferred for each row execute function catalogue.check_live_label();
create constraint trigger live_label after update on catalogue.product_revisions
  deferrable initially deferred for each row when (old.status is distinct from new.status)
  execute function catalogue.check_live_label();
