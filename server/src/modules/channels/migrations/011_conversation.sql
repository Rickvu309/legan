alter table channels_inbound drop constraint channels_inbound_check2;
alter table channels_inbound add constraint channels_inbound_item check (work_item_id is null or status = 'processed');
alter table channels_outbound alter column work_item_id drop not null;
alter table channels_sends alter column work_item_id drop not null;
alter table channels_runs alter column work_item_id drop not null;

alter table channels_inbound add column recorded boolean not null default false;
alter table channels_sends add column recorded boolean not null default false;
create index channels_inbound_unrecorded on channels_inbound (seq) where not recorded;
create index channels_sends_unrecorded on channels_sends (created_at) where not recorded;
