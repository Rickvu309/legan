alter table runs_runs drop constraint runs_runs_queued_cause_check;
alter table runs_runs add constraint runs_runs_queued_cause_check check (queued_cause in ('no_computer', 'all_offline', 'agent_not_ready', 'chosen_removed', 'chosen_offline', 'chosen_not_ready', 'still_held', 'all_paused', 'chosen_paused', 'sign_in', 'source_gone', 'hub_off', 'hub_limit', 'computer_full', 'plan_limit'));
