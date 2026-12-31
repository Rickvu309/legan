lock table machines_computers in exclusive mode;

alter table machines_on_times
  add column told_at timestamptz,
  add column told_nights boolean not null default false,
  add column set_on boolean,
  drop constraint machines_on_times_ended_check,
  add constraint machines_on_times_ended_check check (ended in ('asleep', 'restarted', 'not_running', 'no_internet', 'not_heard', 'stopped', 'turned_off'));
