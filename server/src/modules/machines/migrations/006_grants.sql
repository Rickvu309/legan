create table machines_grants (
  id text primary key,
  token_hash text not null unique,
  account_id text not null,
  run_id text not null,
  caller_id text not null,
  holder_id text not null,
  sign_in_id text not null,
  proof text not null,
  issued_at timestamptz not null,
  opened_at timestamptz,
  caller_address text,
  session text unique,
  redeemed_at timestamptz,
  ended_at timestamptz,
  ended_reason text
);

create index machines_grants_run on machines_grants (run_id) where ended_at is null;
create index machines_grants_account on machines_grants (account_id, issued_at);
