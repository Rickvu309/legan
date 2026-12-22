create table decks_drafts (
  run_id text primary key,
  account_id text not null,
  session_id text not null,
  document_id text,
  title text not null,
  token_hash text not null unique,
  deck jsonb,
  rev integer not null default 0,
  kept boolean not null default false,
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create index decks_drafts_session on decks_drafts (account_id, session_id, updated_at desc);
