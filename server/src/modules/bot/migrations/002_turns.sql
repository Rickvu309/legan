create table bot_turns (
  id text primary key,
  account_id text not null,
  state text not null default 'waiting',
  channel text not null,
  first_at timestamptz(3) not null,
  look_at timestamptz(3) not null,
  held_by text references bot_entries (id) on delete set null,
  now jsonb,
  now_at timestamptz(3),
  started_at timestamptz(3),
  ended_at timestamptz(3),
  constraint bot_turns_state check (state in ('waiting', 'running', 'done', 'asked', 'failed', 'stopped', 'lost')),
  constraint bot_turns_ended check ((state in ('waiting', 'running')) = (ended_at is null)),
  constraint bot_turns_started check (state <> 'waiting' or started_at is null),
  constraint bot_turns_now check ((now is null) = (now_at is null) and (now is null or ended_at is null))
);

create unique index bot_turns_one_waiting on bot_turns (account_id) where state = 'waiting';
create unique index bot_turns_one_running on bot_turns (account_id) where state = 'running';
create index bot_turns_look on bot_turns (look_at) where state = 'waiting' and held_by is null;
create index bot_turns_started on bot_turns (account_id, started_at) where started_at is not null;
create index bot_turns_held_by on bot_turns (held_by) where held_by is not null;

create table bot_turn_entries (
  entry_id text primary key references bot_entries (id) on delete cascade,
  turn_id text not null references bot_turns (id) on delete cascade,
  account_id text not null,
  lost smallint not null default 0
);

create index bot_turn_entries_turn on bot_turn_entries (turn_id);

create table bot_people (
  account_id text primary key,
  paused_at timestamptz(3),
  paused_until timestamptz(3),
  constraint bot_people_pause check (paused_until is null or paused_at is not null)
);
