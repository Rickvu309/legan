create table machines_sources (
  id text primary key,
  account_id text not null,
  machine_id text not null references machines_computers (id) on delete cascade,
  local_id text not null,
  agent text not null,
  name text not null,
  kind text not null check (kind in ('key', 'local')),
  host text not null,
  model text,
  rev integer not null,
  refused_rev integer,
  version integer not null default 1,
  problem text,
  is_on boolean not null default true,
  gone_at timestamptz,
  shown jsonb,
  unique (machine_id, local_id)
);

create index machines_sources_owner on machines_sources (account_id);
