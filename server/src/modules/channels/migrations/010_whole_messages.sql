alter table channels_inbound drop constraint channels_inbound_status_check;
alter table channels_inbound add constraint channels_inbound_status_check check (status in ('accepted', 'held', 'ignored', 'processed', 'failed'));
update channels_inbound set status = 'failed', claim_token = null, claimed_until = null where status = 'accepted' and attempts >= 5;

alter table channels_inbound add column album text;
alter table channels_inbound add column joined_to text;
alter table channels_inbound add column limit_told_at timestamptz;
create index channels_inbound_album on channels_inbound (account_id, album) where album is not null;
create index channels_inbound_joined on channels_inbound (joined_to) where joined_to is not null;
create index channels_inbound_limit_told on channels_inbound (account_id, channel, limit_told_at) where limit_told_at is not null;

alter table channels_runs add column kind text not null default 'work' check (kind in ('work', 'chat'));
create index channels_runs_recent on channels_runs (kind, created_at);
