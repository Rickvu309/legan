create table subagents_starts (
  n bigint generated always as identity,
  account_id text not null,
  main_session text not null,
  request_key text not null,
  started_by text not null,
  main_run text not null,
  request_run text not null,
  session_id text not null,
  run_id text not null,
  title text not null,
  is_next boolean not null,
  created_at timestamptz not null,
  stopped_by text check (stopped_by in ('person', 'main_agent', 'with_main')),
  primary key (account_id, main_session, request_key),
  unique (account_id, run_id)
);
create index subagents_starts_session on subagents_starts (account_id, session_id);
create index subagents_starts_request on subagents_starts (account_id, request_run, is_next);
