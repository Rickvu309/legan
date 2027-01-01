create table subagents_builds (
  n bigint generated always as identity,
  account_id text not null,
  press text not null,
  work_order text not null,
  main_session text not null,
  main_run text not null,
  request_run text not null,
  started_by text not null,
  created_at timestamptz not null,
  stopped_by text check (stopped_by in ('person', 'main_agent', 'with_main')),
  stopped_at timestamptz,
  primary key (account_id, press, work_order)
);
create index subagents_builds_main on subagents_builds (account_id, main_session, n);
create index subagents_builds_request on subagents_builds (account_id, request_run);
