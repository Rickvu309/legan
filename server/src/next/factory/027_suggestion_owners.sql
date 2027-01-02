create table factory_suggestion_owners (
  account_id text not null,
  suggestion text not null,
  connection_id text not null,
  primary key (account_id, suggestion)
);
create index factory_suggestion_owners_connection on factory_suggestion_owners (account_id, connection_id);
