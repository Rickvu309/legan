create table factory_counters (
  account_id text not null,
  kind text not null check (kind in ('requirement', 'blueprint', 'workOrder')),
  n integer not null,
  primary key (account_id, kind)
);

create table factory_requests (
  account_id text not null,
  key text not null,
  response jsonb not null,
  created_at timestamptz not null,
  primary key (account_id, key)
);

create table factory_revisions (
  account_id text not null,
  object_id text not null,
  n integer not null,
  kind text not null check (kind in ('requirement', 'blueprint')),
  project text not null,
  key text not null,
  title text not null,
  body jsonb not null,
  criteria jsonb not null,
  requirements jsonb not null,
  mark text not null,
  cause text not null check (cause in ('approved', 'pinned', 'proposal')),
  by text not null,
  at timestamptz not null,
  primary key (account_id, object_id, n)
);
