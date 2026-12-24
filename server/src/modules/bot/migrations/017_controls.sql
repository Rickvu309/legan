create table bot_notice_people (
  account_id text primary key,
  needs_you text not null default 'at_once',
  finished text not null default 'at_once',
  failed text not null default 'at_once',
  due text not null default 'morning',
  quiet_from smallint not null default 1260,
  quiet_to smallint not null default 420,
  daily_limit smallint not null default 6,
  paused_at timestamptz(3),
  paused_until timestamptz(3),
  destination text,
  chosen_at timestamptz(3),
  zone text,
  zone_asked_at timestamptz(3),
  sent_on text,
  sent smallint not null default 0,
  morning_on text,
  look_at timestamptz(3) not null,
  constraint bot_notice_people_kinds check (needs_you in ('at_once', 'morning', 'off') and finished in ('at_once', 'morning', 'off') and failed in ('at_once', 'morning', 'off') and due in ('morning', 'off')),
  constraint bot_notice_people_quiet check (quiet_from between 0 and 1439 and quiet_to between 0 and 1439),
  constraint bot_notice_people_limit check (daily_limit between 1 and 100),
  constraint bot_notice_people_pause check (paused_until is null or paused_at is not null),
  constraint bot_notice_people_destination check ((destination is null) = (chosen_at is null))
);

create index bot_notice_people_look on bot_notice_people (look_at);

create table bot_notice_signals (
  run_id text primary key,
  account_id text not null,
  look_at timestamptz(3) not null
);

create index bot_notice_signals_look on bot_notice_signals (look_at);

create table bot_notice_waits (
  entry_id text primary key references bot_entries (id) on delete cascade,
  account_id text not null,
  need_id text not null,
  until text not null,
  constraint bot_notice_waits_until check (until in ('morning', 'evening'))
);

create index bot_notice_waits_account on bot_notice_waits (account_id);
