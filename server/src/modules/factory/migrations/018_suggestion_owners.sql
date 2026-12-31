create table factory_suggestion_owners (
  account_id text not null,
  suggestion text not null,
  session_id text,
  run_id text,
  connection_id text,
  primary key (account_id, suggestion),
  check (num_nonnulls(session_id, run_id) = case when connection_id is null then 2 else 0 end)
);
create index factory_suggestion_owners_connection on factory_suggestion_owners (account_id, connection_id) where connection_id is not null;
