alter table identity_sessions add column confirmed_at timestamptz;

create table identity_confirmations (
  id text primary key,
  account_id text not null references identity_accounts (id) on delete cascade,
  session_hash bytea not null,
  code_hash bytea not null,
  tries integer not null default 0,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  sent_at timestamptz,
  used_at timestamptz
);

create index identity_confirmations_account on identity_confirmations (account_id, created_at desc);
create index identity_confirmations_session on identity_confirmations (session_hash, created_at desc);
create index identity_confirmations_created on identity_confirmations (created_at);
