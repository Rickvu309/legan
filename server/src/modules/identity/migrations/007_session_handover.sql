alter table identity_sessions add column link_id text, add column signed_in_at timestamptz;

create index identity_sessions_link on identity_sessions (link_id) where link_id is not null;

create table identity_handovers (
  token_hash bytea primary key,
  account_id text not null references identity_accounts (id) on delete cascade,
  source_hash bytea not null references identity_sessions (token_hash) on delete cascade,
  target text not null,
  challenge bytea not null,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  used_at timestamptz
);

create index identity_handovers_source on identity_handovers (source_hash, created_at);
create index identity_handovers_expires on identity_handovers (expires_at);
