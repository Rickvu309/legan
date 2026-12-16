alter table channels_inbound add column planned_item_id text;
alter table channels_inbound add column outcome jsonb;

create table channels_threads (
  account_id text not null,
  work_item_id text not null,
  channel text not null check (channel in ('email', 'telegram')),
  chat_id bigint,
  person_message_id bigint,
  email_to text,
  email_subject text,
  email_last_message_id text,
  email_references jsonb not null default '[]',
  busy_inbound jsonb not null default '[]',
  updated_at timestamptz not null,
  primary key (account_id, work_item_id)
);

create index channels_threads_chat on channels_threads (account_id, chat_id, updated_at desc) where channel = 'telegram';

create table channels_runs (
  run_id text primary key,
  account_id text not null,
  work_item_id text not null,
  inbound_id text not null,
  created_at timestamptz not null
);

create table channels_sends (
  key text primary key,
  account_id text not null,
  work_item_id text not null,
  channel text not null check (channel in ('email', 'telegram')),
  status text not null check (status in ('sending', 'sent')),
  payload jsonb not null,
  created_at timestamptz not null,
  sent_at timestamptz
);
