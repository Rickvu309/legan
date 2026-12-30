create table runs_search (
  account_id text not null,
  person_id text not null,
  session_id text not null,
  run_id text not null,
  kind text not null check (kind in ('title', 'message', 'answer')),
  at timestamptz not null,
  words tsvector not null,
  primary key (account_id, session_id, run_id, kind)
);

create index runs_search_words on runs_search using gin (words);

alter table runs_runs add column searched boolean not null default false;

create index runs_runs_unsearched on runs_runs (account_id, n) where not searched and turn is null;
