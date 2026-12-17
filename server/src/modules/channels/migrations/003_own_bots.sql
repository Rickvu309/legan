drop table channels_telegram_links;
drop table channels_telegram_codes;

create table channels_telegram_bots (
  account_id text primary key,
  bot_id bigint not null unique,
  username text not null,
  hook_id text not null unique,
  secret_hash text not null,
  token_sealed bytea not null,
  token_key_version smallint not null,
  chat_id bigint,
  telegram_user_id bigint,
  chat_username text,
  linked_at timestamptz,
  connected_at timestamptz not null,
  check ((chat_id is null) = (linked_at is null))
);

alter table channels_outbound add column bot_id bigint;
alter table channels_outbound drop constraint channels_outbound_chat_id_telegram_message_id_key;
alter table channels_outbound add constraint channels_outbound_telegram_message unique (bot_id, chat_id, telegram_message_id);
