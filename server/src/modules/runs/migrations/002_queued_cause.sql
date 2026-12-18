alter table runs_runs add column queued_cause text check (queued_cause in ('no_computer', 'all_offline', 'agent_not_ready', 'chosen_removed', 'chosen_offline', 'chosen_not_ready'));
