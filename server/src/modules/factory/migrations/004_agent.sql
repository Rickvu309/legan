create table factory_agent_runs (
  run_id text primary key,
  account_id text not null,
  session_id text not null,
  project text not null,
  token_hash text not null unique,
  created_at timestamptz not null
);
