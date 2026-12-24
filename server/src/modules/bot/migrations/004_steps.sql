create table bot_steps (
  id text primary key,
  account_id text not null,
  turn_id text not null references bot_turns (id) on delete cascade,
  item_id text,
  state text not null default 'proposed',
  constraint bot_steps_state check (state in ('proposed', 'asked', 'taken', 'dropped', 'refused'))
);

create index bot_steps_turn on bot_steps (turn_id);
create index bot_steps_open on bot_steps (account_id) where state in ('proposed', 'asked');

create table bot_step_entries (
  entry_id text primary key references bot_entries (id) on delete cascade,
  step_id text not null references bot_steps (id) on delete cascade,
  account_id text not null
);

create index bot_step_entries_step on bot_step_entries (step_id);

alter table bot_turns
  add column carried text[] not null default '{}',
  add column outside_read boolean not null default false;

alter table bot_entries
  add column sent_at timestamptz(3);
