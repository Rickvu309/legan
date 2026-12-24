create table bot_facts (
  id text primary key,
  account_id text not null,
  entry_id text not null unique references bot_entries (id) on delete cascade,
  text text not null,
  saved_at timestamptz(3) not null,
  constraint bot_facts_text check (char_length(text) between 1 and 500)
);

create index bot_facts_account on bot_facts (account_id, saved_at);

alter table bot_entries
  add column apart boolean not null default false;
