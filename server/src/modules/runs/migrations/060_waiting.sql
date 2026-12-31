create table runs_waiting (
  n bigint generated always as identity,
  id text primary key,
  account_id text not null,
  session_id text not null,
  person_id text not null,
  from_session text,
  written_by jsonb,
  request_key text not null,
  counts_for text,
  message text not null,
  carries text[] not null default '{}',
  sent_at timestamptz not null,
  state text not null default 'waiting',
  run_id text,
  reason text,
  ended_at timestamptz,
  starts_after text,
  unique (account_id, request_key),
  constraint runs_waiting_state check (state in ('waiting', 'started', 'refused', 'stopped'))
);
create index runs_waiting_line on runs_waiting (account_id, session_id, n) where state = 'waiting';
create index runs_waiting_started on runs_waiting (account_id, session_id, n) where state = 'started';
create index runs_waiting_from on runs_waiting (account_id, from_session);
