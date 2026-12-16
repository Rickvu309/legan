create table documents_versions (
  account_id text not null,
  document_id text not null,
  n integer not null,
  kind text not null check (kind in ('document', 'deck')),
  reason text not null check (reason in ('saved', 'conflict', 'agent', 'agent_not_applied', 'restore')),
  by text,
  run_id text,
  restored_from integer,
  doc_rev bigint,
  title text not null,
  content jsonb not null,
  bytes integer not null,
  opened_at timestamptz not null,
  at timestamptz not null,
  primary key (account_id, document_id, n)
);

create table documents_runs (
  account_id text not null,
  run_id text not null,
  session_id text not null,
  document_id text not null,
  kind text not null check (kind in ('document', 'deck')),
  base_rev bigint not null,
  file_id text not null,
  created_at timestamptz not null,
  primary key (account_id, run_id)
);

create index documents_runs_session on documents_runs (account_id, session_id, document_id, created_at desc);

create table documents_requests (
  account_id text not null,
  key text not null,
  response jsonb not null,
  created_at timestamptz not null,
  primary key (account_id, key)
);
