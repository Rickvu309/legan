alter table runs_runs add column tokens jsonb;

create index runs_runs_ended on runs_runs (account_id, ended_at) where ended_at is not null;
