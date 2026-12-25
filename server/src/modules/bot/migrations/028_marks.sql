alter table bot_turns
  add column marks text[] not null default '{}';
