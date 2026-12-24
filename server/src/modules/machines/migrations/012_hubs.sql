create table machines_hubs (
  machine_id text primary key references machines_computers (id) on delete cascade,
  account_id text not null,
  answering boolean not null default false,
  report jsonb,
  shown jsonb
);

create table machines_hub_joins (
  id text primary key,
  account_id text not null,
  caller_id text not null unique references machines_computers (id) on delete cascade,
  hub_id text not null references machines_computers (id) on delete cascade,
  state text not null check (state in ('asked', 'offered', 'joined', 'refused')),
  hash text check (hash ~ '^[0-9a-f]{64}$'),
  address text,
  refused_by text check (refused_by in ('caller', 'hub')),
  refusal text,
  check ((state in ('offered', 'joined')) = (hash is not null and address is not null)),
  check ((state = 'refused') = (refused_by is not null and refusal is not null))
);

create index machines_hub_joins_hub on machines_hub_joins (hub_id);
