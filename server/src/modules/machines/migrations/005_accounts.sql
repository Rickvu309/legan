create table machines_accounts (
  id text primary key,
  account_id text not null,
  machine_id text not null references machines_computers (id) on delete cascade,
  agent text not null,
  detected jsonb,
  connected jsonb,
  connected_at timestamptz,
  checked_at timestamptz not null,
  shown jsonb,
  shown_rev integer not null default 0,
  unique (machine_id, agent)
);

create index machines_accounts_owner on machines_accounts (account_id);
