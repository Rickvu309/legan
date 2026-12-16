create table runs_runs (
  id text primary key,
  n bigserial not null,
  account_id text not null,
  session_id text not null,
  request_id text,
  issue_id text,
  document_id text,
  project_id text,
  sources jsonb not null default '[]',
  agent text not null check (agent in ('claude', 'codex')),
  model text,
  message text not null,
  prompt text not null,
  inputs jsonb not null,
  resume_session_id text,
  folder text not null,
  machine_id text,
  claimed_by text,
  state text not null check (state in ('queued', 'running', 'stopping', 'waiting_input', 'done', 'failed', 'stopped', 'lost')),
  lost_while text check (lost_while in ('running', 'stopping')),
  stop_requested_at timestamptz,
  stop_sent_at timestamptz,
  lease_hash text,
  lease_expires_at timestamptz,
  last_seq integer not null default 0,
  agent_session_id text,
  agent_model text,
  question text,
  result_text text,
  error text,
  reason text,
  result_files jsonb not null default '[]',
  cost_usd double precision,
  duration_ms bigint,
  queued_reason text,
  rev integer not null default 0,
  shown_seq integer not null default 0,
  shown_at timestamptz,
  created_at timestamptz not null,
  claimed_at timestamptz,
  ended_at timestamptz,
  unique (account_id, request_id)
);

create index runs_runs_queued on runs_runs (account_id, n) where state = 'queued';
create index runs_runs_leases on runs_runs (lease_expires_at) where state in ('running', 'stopping');
create index runs_runs_session on runs_runs (account_id, session_id, n);
create index runs_runs_claimed on runs_runs (claimed_by) where state in ('running', 'stopping');
create index runs_runs_lagging on runs_runs (shown_at) where shown_seq < last_seq;

create table runs_events (
  run_id text not null,
  seq integer not null,
  type text not null,
  data jsonb not null,
  created_at timestamptz not null,
  primary key (run_id, seq)
);

create table runs_artifacts (
  run_id text not null,
  path text not null,
  sha256 text not null,
  file_id text not null,
  created_at timestamptz not null,
  primary key (run_id, path, sha256)
);

create table runs_sessions (
  account_id text not null,
  session_id text not null,
  activities jsonb not null,
  runs jsonb not null,
  plan jsonb,
  agent_session_id text,
  primary key (account_id, session_id)
);
