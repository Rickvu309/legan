alter table runs_waiting add column told_at timestamptz;
alter table runs_waiting add column taken_at timestamptz;
alter table runs_waiting add column leaves_at timestamptz;
alter table runs_waiting add column not_now text;
alter table runs_runs add column takes_messages boolean;
