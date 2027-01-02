create table subagents_goes_on (
  account_id text not null,
  session_id text not null,
  run_id text not null,
  from_runs text[] not null,
  n bigint generated always as identity,
  primary key (account_id, session_id, run_id)
);
alter table subagents_asks add column ended_run text;
create index subagents_asks_open on subagents_asks (account_id, asked_session) where kind = 'work' and ended_run is null;
