lock table machines_computers in exclusive mode;

create table machines_hub_hours (
  hub_id text not null references machines_computers (id) on delete cascade,
  at timestamptz not null,
  ledger text not null,
  account_id text not null,
  tokens bigint not null check (tokens >= 0),
  requests bigint not null check (requests >= 0),
  primary key (hub_id, at, ledger)
);
