alter table runs_runs add column moving jsonb;
create index runs_runs_moving on runs_runs (id) where moving->>'state' = 'stopping';
