alter table runs_runs add column work jsonb;
alter table runs_runs add column evidence jsonb;
alter table runs_runs add column pull_request jsonb;
create index runs_runs_work on runs_runs (account_id, (work->>'order'), n) where work is not null;
