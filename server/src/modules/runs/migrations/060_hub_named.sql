create index runs_runs_hub_named on runs_runs (account_id, (bound->>'source')) where bound->>'source' like '%/hub/%';
