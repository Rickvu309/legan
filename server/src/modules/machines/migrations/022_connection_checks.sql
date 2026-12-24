create table machines_connection_checks (
  account_id text not null,
  caller_id text not null references machines_computers (id) on delete cascade,
  holder_id text not null references machines_computers (id) on delete cascade,
  way text not null check (way in ('accounts', 'hub')),
  join_id text references machines_hub_joins (id) on delete cascade,
  id text not null unique,
  asked_at timestamptz not null,
  started_at timestamptz,
  ticket_hash text unique,
  redeemed_at timestamptz,
  word_hash text,
  caller_mark text,
  result text,
  checked_at timestamptz,
  told text,
  primary key (caller_id, holder_id, way),
  check ((way = 'hub') = (join_id is not null))
);

create index machines_connection_checks_holder on machines_connection_checks (holder_id);
create index machines_connection_checks_join on machines_connection_checks (join_id);
