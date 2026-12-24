alter table runs_runs add column turn text;

alter table runs_runs add constraint runs_runs_turn check (turn is null or (mode = 'chat' and not web and work is null and issue_id is null and document_id is null));

alter table runs_runs add constraint runs_runs_turn_text check (
  turn is null or state in ('running', 'stopping')
  or (message = '' and prompt = '' and result_text is null and question is null and error is null and agent_session_id is null and lost_while is null)
);
