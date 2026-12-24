create table machines_address_checks (
  source_id text primary key references machines_sources (id) on delete cascade,
  id text not null unique,
  rev integer not null,
  asked_at timestamptz not null,
  sent_at timestamptz,
  result text,
  checked_at timestamptz
);
