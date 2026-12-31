create table subagents_wishes (
  n bigint generated always as identity,
  id text primary key,
  account_id text not null,
  person_id text not null,
  main_session text not null,
  asked_session text not null,
  kind text not null,
  message text not null,
  main_run text not null,
  request_run text not null,
  agent text not null,
  state text not null default 'open',
  reason text,
  created_at timestamptz not null,
  ended_at timestamptz,
  constraint subagents_wishes_kind check (kind in ('read', 'ask', 'work')),
  constraint subagents_wishes_state check (state in ('open', 'sent', 'no', 'gone'))
);
create unique index subagents_wishes_open on subagents_wishes (account_id, main_session, asked_session) where state = 'open';
create index subagents_wishes_main on subagents_wishes (account_id, main_session, n);
create index subagents_wishes_asked on subagents_wishes (account_id, asked_session) where state = 'open';
