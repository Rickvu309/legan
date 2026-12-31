create table subagents_asks (
  n bigint generated always as identity,
  account_id text not null,
  main_session text not null,
  request_key text not null,
  started_by text not null,
  main_run text not null,
  request_run text not null,
  asked_session text not null,
  talk text not null,
  run_id text not null,
  tries int not null default 1,
  created_at timestamptz not null,
  stopped_by text check (stopped_by in ('person', 'main_agent', 'with_main')),
  primary key (account_id, main_session, request_key),
  unique (account_id, run_id)
);
create index subagents_asks_asked on subagents_asks (account_id, asked_session);
create index subagents_asks_request on subagents_asks (account_id, request_run);
