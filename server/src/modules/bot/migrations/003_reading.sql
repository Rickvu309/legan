alter table bot_turns
  add column tools_hash text,
  add column outside boolean not null default false,
  add constraint bot_turns_tools check (tools_hash is null or state = 'running');

create unique index bot_turns_tools_hash on bot_turns (tools_hash) where tools_hash is not null;

create table bot_people (
  account_id text primary key,
  may_read boolean not null default true,
  last_read_at timestamptz(3)
);

alter table bot_entries
  add column folded text generated always as (
    case when origin <> 'outside' and kind in ('message', 'question') then replace(lower(regexp_replace(normalize(text, NFD), '[\u0300-\u036f]', '', 'g')), 'đ', 'd') end
  ) stored;
