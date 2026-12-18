create table channels_stranger_replies (
  address text primary key,
  replied_at timestamptz not null
);
create index channels_inbound_held on channels_inbound (account_id, received_at) where status = 'held';
