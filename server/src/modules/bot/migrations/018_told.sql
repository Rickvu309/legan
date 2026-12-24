create table bot_notice_told (
  account_id text not null,
  fact text not null,
  entry_id text,
  kind text not null,
  less text,
  at timestamptz(3) not null,
  primary key (account_id, fact)
);

create unique index bot_notice_told_entry on bot_notice_told (entry_id);

insert into bot_notice_told (account_id, fact, entry_id, kind, less, at)
select account_id, substr(key, length('notice:' || account_id || ':') + 1), id, subkind, content->>'less', at
from bot_entries where kind = 'notice' and starts_with(key, 'notice:' || account_id || ':');
