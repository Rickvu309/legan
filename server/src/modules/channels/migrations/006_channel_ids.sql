alter table channels_inbound drop constraint channels_inbound_channel_check;
alter table channels_inbound add constraint channels_inbound_channel_check check (channel ~ '^[a-z][a-z0-9-]{1,30}$');
alter table channels_outbound drop constraint channels_outbound_channel_check;
alter table channels_outbound add constraint channels_outbound_channel_check check (channel ~ '^[a-z][a-z0-9-]{1,30}$');
alter table channels_threads drop constraint channels_threads_channel_check;
alter table channels_threads add constraint channels_threads_channel_check check (channel ~ '^[a-z][a-z0-9-]{1,30}$');
alter table channels_sends drop constraint channels_sends_channel_check;
alter table channels_sends add constraint channels_sends_channel_check check (channel ~ '^[a-z][a-z0-9-]{1,30}$');
