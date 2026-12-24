create table bot_entries (
  id text primary key,
  seq bigint generated always as identity,
  account_id text not null,
  key text not null,
  kind text not null,
  subkind text,
  author text not null,
  origin text not null,
  channel text not null,
  item_id text,
  text text,
  content jsonb not null default '{}',
  reason text,
  held_back text,
  belongs_to text references bot_entries (id) on delete set null,
  refs text[] not null default '{}',
  version integer not null default 1,
  expires_at timestamptz(3),
  answer text,
  answered_at timestamptz(3),
  at timestamptz(3) not null,
  changed_at timestamptz(3) not null,
  constraint bot_entries_fact unique (account_id, key),
  constraint bot_entries_kind check (kind in ('message', 'card', 'notice', 'question')),
  constraint bot_entries_subkind check ((kind in ('card', 'notice')) = (subkind is not null) and subkind ~ '^[a-z][a-z_]{1,30}$'),
  constraint bot_entries_author check (author in ('person', 'legan')),
  constraint bot_entries_origin check (origin = 'outside' or (origin = 'own' and author = 'person') or (origin = 'legan' and author = 'legan')),
  constraint bot_entries_channel check (channel ~ '^[a-z][a-z0-9-]{1,30}$'),
  constraint bot_entries_card_text check (kind <> 'card' or text is null),
  constraint bot_entries_reason check (kind not in ('notice', 'question') or reason is not null),
  constraint bot_entries_question check ((kind = 'question') = (expires_at is not null)),
  constraint bot_entries_answer check ((answer is null) = (answered_at is null) and (answer is null or kind = 'question'))
);

create index bot_entries_page on bot_entries (account_id, at desc, seq desc);
create index bot_entries_refs on bot_entries using gin (refs);
create index bot_entries_belongs_to on bot_entries (belongs_to) where belongs_to is not null;
