alter table channels_inbound add column waits_for text;
alter table channels_inbound add column wordless boolean not null default false;
alter table channels_inbound add column step text;
alter table channels_inbound add column run_id text;

create index channels_inbound_waiting on channels_inbound (account_id, waits_for, seq) where waits_for is not null;
create index channels_inbound_run on channels_inbound (run_id) where run_id is not null;

update channels_inbound i set run_id = r.run_id from channels_runs r where r.inbound_id = i.id;

update channels_inbound i set waits_for = i.work_item_id, wordless = coalesce(i.outcome->>'bare' = 'true', false)
where i.status = 'processed' and i.run_id is null
  and (i.outcome->>'bare' = 'true' or exists (
    select 1 from channels_threads t where t.account_id = i.account_id and t.work_item_id = i.work_item_id and t.busy_inbound @> to_jsonb(i.id)))
  and not exists (
    select 1 from channels_runs r join channels_inbound later on later.id = r.inbound_id
    where r.account_id = i.account_id and r.work_item_id = i.work_item_id and later.seq > i.seq);
