create table subagents_deleted (
  account_id text not null,
  main_session text not null,
  session_id text not null,
  person_id text not null,
  main_run text not null,
  number int not null,
  title text,
  tell_each boolean not null,
  unread int not null,
  deleted_at timestamptz not null,
  primary key (account_id, main_session, session_id)
);
