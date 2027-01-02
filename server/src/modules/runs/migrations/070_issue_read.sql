alter table runs_runs add column issue_read jsonb;
create index runs_issue_expiry on runs_runs (ended_at) where work->>'action' = 'issues' and (issue_read is not null or work ? 'query');
create index runs_issue_readers on runs_runs (account_id, started_by) where work->>'action' = 'issues' and (state in ('queued', 'running') or issue_read is not null);
create index runs_issue_waiting on runs_runs (created_at) where state = 'queued' and work->>'action' = 'issues';
