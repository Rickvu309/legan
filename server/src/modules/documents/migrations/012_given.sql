create table documents_given (
  account_id text not null,
  run_id text not null,
  document_id text not null,
  session_id text not null,
  n integer not null,
  kind text not null check (kind in ('document', 'deck')),
  path text,
  base_rev bigint not null,
  base_sha256 text not null,
  joined boolean not null default false,
  created_at timestamptz not null,
  primary key (account_id, run_id, document_id)
);

create index documents_given_session on documents_given (account_id, session_id);
