create table runs_search (
  account_id text not null,
  person_id text not null,
  session_id text not null,
  run_id text not null,
  kind text not null check (kind in ('title', 'message', 'answer')),
  at timestamptz not null,
  size integer not null,
  words tsvector not null,
  primary key (account_id, session_id, run_id, kind)
) with (toast_tuple_target = 128);

alter table runs_search alter column words set storage external;

create index runs_search_words on runs_search using gin (words);

create index runs_search_newest on runs_search (account_id, person_id, at desc);

alter table runs_runs add column searched boolean not null default false;

create index runs_runs_unsearched on runs_runs (account_id, n) where not searched and turn is null;
