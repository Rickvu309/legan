create table factory_cases_read (
  account_id text not null,
  session_id text not null,
  test_case text not null,
  primary key (account_id, session_id, test_case)
);
