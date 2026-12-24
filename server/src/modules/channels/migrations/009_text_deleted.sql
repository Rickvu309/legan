alter table channels_inbound add column text_deleted_at timestamptz;
alter table channels_sends add column text_deleted_at timestamptz;
create index channels_inbound_text on channels_inbound (received_at) where text_deleted_at is null;
create index channels_inbound_raw_file on channels_inbound (raw_file_key) where raw_file_key is not null;
create index channels_sends_text on channels_sends (created_at) where text_deleted_at is null;
