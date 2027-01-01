create index runs_runs_moves_waiting on runs_runs (id) where moving->>'state' = 'starting';
