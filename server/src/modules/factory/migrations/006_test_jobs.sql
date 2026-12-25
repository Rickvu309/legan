create table factory_test_jobs (
  account_id text not null,
  run_id text not null,
  cases jsonb not null,
  primary key (account_id, run_id)
);
