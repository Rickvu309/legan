create table subagents_runs (
  run_id text primary key,
  account_id text not null,
  person_id text not null,
  session_id text not null,
  outside boolean not null,
  token_hash text not null unique,
  created_at timestamptz not null
);
