create table subagents_talks (
  account_id text not null,
  id text not null,
  person_id text not null,
  main_session text not null,
  asked_session text not null,
  rev int not null default 1,
  shown text not null,
  goes_on boolean not null,
  needs_you boolean not null,
  changed_at timestamptz not null,
  closed text not null default '',
  closed_at timestamptz,
  primary key (account_id, id)
);
create index subagents_talks_main on subagents_talks (account_id, main_session);
create index subagents_talks_asked on subagents_talks (account_id, asked_session);
create index subagents_asks_talk on subagents_asks (account_id, talk);
