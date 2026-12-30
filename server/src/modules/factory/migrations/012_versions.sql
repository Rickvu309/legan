create table factory_versions (
  account_id text not null,
  object_id text not null,
  n integer not null,
  kind text not null check (kind in ('requirement', 'blueprint')),
  title text not null,
  body jsonb not null,
  criteria jsonb not null,
  mark text not null,
  bytes integer not null,
  reason text not null check (reason in ('saved', 'suggestion', 'undo', 'restore')),
  by text not null,
  session text,
  restored_from jsonb,
  revision integer,
  opened_at timestamptz not null,
  at timestamptz not null,
  primary key (account_id, object_id, n)
);
