create table subagents_brought (
  account_id text not null,
  main_session text not null,
  told_in text not null,
  sub_run text not null,
  primary key (account_id, told_in, sub_run)
);
create index subagents_brought_main on subagents_brought (account_id, main_session);
insert into subagents_brought (account_id, main_session, told_in, sub_run)
select distinct account_id, main_session, told_in, sub_run from subagents_told where told_in is not null and has_words;
