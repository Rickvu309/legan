create table subagents_move_suggestions (
  account_id text not null,
  person_id text not null,
  main_session text not null,
  request_run text not null,
  main_run text not null,
  id text not null,
  place jsonb,
  primary key (account_id, main_session, request_run)
);
