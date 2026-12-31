lock table machines_computers in exclusive mode;

create table machines_on_times (
  machine_id text not null references machines_computers (id) on delete cascade,
  account_id text not null,
  kind text not null check (kind in ('computer', 'hub')),
  started_at timestamptz not null,
  ended_at timestamptz,
  ended text check (ended in ('asleep', 'restarted', 'not_running', 'no_internet', 'not_heard')),
  primary key (machine_id, kind, started_at),
  check ((ended_at is null) = (ended is null)),
  check (ended_at >= started_at)
);

create unique index machines_on_times_running on machines_on_times (machine_id, kind) where ended_at is null;
