alter table runs_runs add column kind text check (kind in ('chat', 'document', 'message', 'thread', 'factory_chat', 'build', 'test', 'delivery', 'checks'));
alter table runs_runs add column source text;
alter table runs_runs add column source_label text;
alter table runs_runs add column source_reason text check (source_reason in ('picked', 'your_setting', 'default_agent', 'continues', 'sent_by_hand', 'built_here'));
alter table runs_runs add column computer_reason text check (computer_reason in ('picked', 'your_default', 'holds_conversation', 'has_repository', 'same_source', 'built_here'));
alter table runs_runs add column bound jsonb;
alter table runs_runs drop constraint runs_runs_queued_cause_check;
alter table runs_runs add constraint runs_runs_queued_cause_check check (queued_cause in ('no_computer', 'all_offline', 'agent_not_ready', 'chosen_removed', 'chosen_offline', 'chosen_not_ready', 'still_held', 'all_paused', 'chosen_paused', 'sign_in', 'source_gone', 'hub_off', 'computer_full'));
