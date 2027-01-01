create table subagents_told (
  account_id text not null,
  main_session text not null,
  sub_run text not null,
  what text not null,
  told_in text,
  has_words boolean not null,
  told_at timestamptz not null,
  times int not null default 1,
  primary key (account_id, main_session, sub_run, what)
);
create index subagents_told_in on subagents_told (account_id, told_in);
alter table subagents_starts add column tell_each boolean not null default false;
