create table subagents_reviews (
  id text primary key,
  account_id text not null,
  person_id text not null,
  main_session text not null,
  asked_session text not null,
  request_run text not null,
  created_at timestamptz not null,
  stopped_at timestamptz
);
create index subagents_reviews_main on subagents_reviews (account_id, main_session, asked_session);
create index subagents_reviews_asked on subagents_reviews (account_id, asked_session);
alter table subagents_asks add column review text;
alter table subagents_wishes add column review boolean not null default false;
