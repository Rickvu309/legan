alter table runs_runs drop constraint runs_runs_agent_check;
alter table runs_runs add constraint runs_runs_agent_check check (agent in ('claude', 'codex', 'grok'));
