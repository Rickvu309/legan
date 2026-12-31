alter table runs_runs add column ask jsonb;

alter table runs_runs drop constraint runs_runs_turn;
alter table runs_runs add constraint runs_runs_turn check (
  turn is null or (work is null and issue_id is null and document_id is null and (ask is not null or (mode = 'chat' and not web)))
);

alter table runs_runs drop constraint runs_runs_turn_text;
alter table runs_runs add constraint runs_runs_turn_text check (
  turn is null or ask is not null or state in ('running', 'stopping')
  or (message = '' and prompt = '' and result_text is null and question is null and error is null and agent_session_id is null and lost_while is null)
);

alter table runs_runs add constraint runs_runs_ask check (ask is null or turn is not null);
