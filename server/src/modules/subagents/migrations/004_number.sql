create table subagents_counts (
  account_id text not null,
  main_session text not null,
  given int not null,
  primary key (account_id, main_session)
);
alter table subagents_starts add column number int;
update subagents_starts s set number = o.number
from (
  select account_id, main_session, session_id, row_number() over (partition by account_id, main_session order by min(n)) as number
  from subagents_starts group by account_id, main_session, session_id
) o
where s.account_id = o.account_id and s.main_session = o.main_session and s.session_id = o.session_id;
alter table subagents_starts alter column number set not null;
insert into subagents_counts (account_id, main_session, given)
select account_id, main_session, max(number) from subagents_starts group by account_id, main_session;
