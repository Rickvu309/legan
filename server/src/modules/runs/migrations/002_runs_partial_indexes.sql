create index runs_runs_claimed_state on runs_runs (claimed_by, state, claimed_at) where state in ('running', 'stopping');
create index runs_runs_agent_session on runs_runs (account_id, session_id, agent, n desc) where agent_session_id is not null;
