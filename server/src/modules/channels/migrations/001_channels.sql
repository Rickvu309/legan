create table channels_inbound (
  id text primary key,
  seq bigint generated always as identity,
  channel text not null check (channel in ('email', 'telegram')),
  source_id text not null,
  account_id text,
  status text not null check (status in ('accepted', 'held', 'ignored', 'processed')),
  reason text,
  kind text not null,
  continues_item_id text,
  work_item_id text,
  raw_file_key text,
  payload jsonb not null,
  received_at timestamptz not null,
  claim_token text,
  claimed_until timestamptz,
  attempts integer not null default 0,
  processed_at timestamptz,
  unique (channel, source_id),
  check (status not in ('accepted', 'processed') or account_id is not null),
  check (status <> 'held' or reason is not null),
  check ((status = 'processed') = (work_item_id is not null))
);

create index channels_inbound_pending on channels_inbound (seq) where status = 'accepted';
create index channels_inbound_account on channels_inbound (account_id, received_at);

create table channels_accounts (
  account_id text primary key,
  seeded_at timestamptz not null
);

create table channels_email_senders (
  account_id text not null,
  address text not null,
  verified_at timestamptz,
  verify_hash text,
  verify_expires_at timestamptz,
  created_at timestamptz not null,
  primary key (account_id, address)
);

create unique index channels_email_senders_verified on channels_email_senders (address) where verified_at is not null;
create unique index channels_email_senders_verify on channels_email_senders (verify_hash) where verify_hash is not null;

create table channels_reply_tokens (
  token text primary key,
  account_id text not null,
  work_item_id text not null,
  created_at timestamptz not null,
  unique (account_id, work_item_id)
);

create table channels_telegram_links (
  account_id text primary key,
  telegram_user_id bigint not null unique,
  chat_id bigint not null,
  username text,
  linked_at timestamptz not null
);

create table channels_telegram_codes (
  code_hash text primary key,
  account_id text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null
);

create index channels_telegram_codes_account on channels_telegram_codes (account_id);

create table channels_outbound (
  id text primary key,
  account_id text not null,
  work_item_id text not null,
  channel text not null check (channel in ('email', 'telegram')),
  chat_id bigint,
  telegram_message_id bigint,
  email_message_id text,
  created_at timestamptz not null,
  unique (chat_id, telegram_message_id),
  unique (email_message_id),
  check ((channel = 'telegram') = (chat_id is not null and telegram_message_id is not null)),
  check ((channel = 'email') = (email_message_id is not null))
);

create index channels_outbound_item on channels_outbound (account_id, work_item_id);
