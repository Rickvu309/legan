lock table machines_computers in exclusive mode;

create table machines_hub_requests (
  machine_id text not null references machines_computers (id) on delete cascade,
  account_id text not null,
  action text not null,
  id text not null unique,
  asked_at timestamptz not null,
  started_at timestamptz,
  answered_at timestamptz,
  reason text,
  primary key (machine_id, action),
  check (started_at is not null or answered_at is null),
  check (answered_at is not null or reason is null)
);

alter table machines_hubs add column turned_at timestamptz;
