create table bot_buttons (
  entry_id text primary key references bot_entries (id) on delete cascade,
  account_id text not null,
  channel text not null,
  token_hashes text[] not null
);

create index bot_buttons_token_hashes on bot_buttons using gin (token_hashes);
