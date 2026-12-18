alter table channels_inbound add column sender text;
alter table channels_inbound add column fingerprint text;
create index channels_inbound_repeats on channels_inbound (account_id, channel, sender, fingerprint, received_at) where fingerprint is not null;
