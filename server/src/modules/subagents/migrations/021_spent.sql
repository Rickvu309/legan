create table subagents_spent (
  account_id text not null,
  request_run text not null,
  starts int not null,
  messages int not null,
  primary key (account_id, request_run)
);
