create table machines_code_grants (
  id text primary key,
  token_hash text not null unique,
  account_id text not null,
  person_id text not null,
  run_id text not null,
  caller_id text not null references machines_computers (id) on delete cascade,
  holder_id text not null references machines_computers (id) on delete cascade,
  repository text not null,
  commit_hash text not null,
  proof text not null,
  issued_at timestamptz not null,
  opened_at timestamptz,
  caller_address text,
  session text unique,
  redeemed_at timestamptz,
  ended_at timestamptz
);

create index machines_code_grants_run on machines_code_grants (run_id) where ended_at is null;
create index machines_code_grants_account on machines_code_grants (account_id, issued_at);
create index machines_code_grants_caller on machines_code_grants (caller_id);
create index machines_code_grants_holder on machines_code_grants (holder_id);
