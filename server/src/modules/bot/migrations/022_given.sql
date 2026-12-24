alter table bot_turns
  add column given text[] not null default '{}';
