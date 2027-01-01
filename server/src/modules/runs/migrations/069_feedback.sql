alter table runs_runs add column feedback jsonb;
create index runs_feedback_expiry on runs_runs (ended_at) where feedback is not null;
create index runs_feedback_waiting on runs_runs (state, created_at) where work->>'action' = 'feedback' and state in ('queued', 'running', 'lost', 'stopping');
