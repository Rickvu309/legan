alter table runs_runs add column confirmed_at timestamptz;
update runs_runs set confirmed_at = claimed_at where state in ('running', 'stopping', 'lost');
