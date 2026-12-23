create table factory_agent_runs (
  run_id text primary key,
  account_id text not null,
  session_id text not null,
  project text not null,
  token_hash text not null unique,
  created_at timestamptz not null
);

create table factory_decisions (
  account_id text not null,
  id text not null,
  undo jsonb not null,
  undone_at timestamptz,
  created_at timestamptz not null,
  primary key (account_id, id)
);
