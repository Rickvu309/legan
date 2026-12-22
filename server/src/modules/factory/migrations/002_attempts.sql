create table factory_attempts (
  account_id text not null,
  id text not null,
  body jsonb not null,
  primary key (account_id, id)
);
