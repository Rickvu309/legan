create table channels_asked (
  inbound_id text not null,
  run_id text not null,
  account_id text not null,
  work_item_id text,
  seq bigint not null,
  primary key (inbound_id, run_id)
);

create function channels_keep_asked() returns trigger language plpgsql as $$
declare
  changed text;
  message record;
  joined record;
begin
  foreach changed in array new.id || array(select id from channels_inbound where joined_to = new.id order by seq for update) loop
    delete from channels_asked where inbound_id = changed;
    select id, seq, account_id, run_id, joined_to, text_deleted_at into message from channels_inbound where id = changed;
    continue when message.account_id is null or message.text_deleted_at is not null;
    select account_id, run_id into joined from channels_inbound where id = message.joined_to;
    insert into channels_asked (inbound_id, run_id, account_id, work_item_id, seq)
    select message.id, heard.run_id, message.account_id, (select work_item_id from channels_runs where run_id = heard.run_id and account_id = message.account_id), message.seq
    from (values (message.run_id), (case when joined.account_id = message.account_id then joined.run_id end)) heard(run_id)
    where heard.run_id is not null
    on conflict do nothing;
  end loop;
  return null;
end $$;

create trigger channels_inbound_asked_stored after insert on channels_inbound
for each row when (new.run_id is not null or new.joined_to is not null) execute function channels_keep_asked();

create trigger channels_inbound_asked_changed after update of run_id, joined_to, account_id, text_deleted_at on channels_inbound
for each row when ((old.run_id, old.joined_to, old.account_id, old.text_deleted_at is null) is distinct from (new.run_id, new.joined_to, new.account_id, new.text_deleted_at is null))
execute function channels_keep_asked();

insert into channels_asked (inbound_id, run_id, account_id, work_item_id, seq)
select m.id, heard.run_id, m.account_id, r.work_item_id, m.seq
from (
  select id, run_id from channels_inbound where run_id is not null
  union select j.id, p.run_id from channels_inbound p join channels_inbound j on j.joined_to = p.id and j.account_id = p.account_id where p.run_id is not null
) heard
join channels_inbound m on m.id = heard.id
left join channels_runs r on r.run_id = heard.run_id and r.account_id = m.account_id
where m.account_id is not null and m.text_deleted_at is null;

create index channels_asked_run on channels_asked (account_id, run_id, seq desc);
create index channels_asked_item on channels_asked (account_id, work_item_id, seq desc) where work_item_id is not null;
