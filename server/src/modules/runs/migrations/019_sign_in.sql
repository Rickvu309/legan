alter table runs_runs add column sign_in text;
alter table runs_runs drop constraint runs_runs_queued_cause_check;
alter table runs_runs add constraint runs_runs_queued_cause_check check (queued_cause in ('no_computer', 'all_offline', 'agent_not_ready', 'chosen_removed', 'chosen_offline', 'chosen_not_ready', 'still_held', 'all_paused', 'chosen_paused', 'sign_in'));
create index runs_runs_open on runs_runs (account_id) where state in ('queued', 'running', 'lost');
