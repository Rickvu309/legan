alter table runs_runs add column mode text check (mode in ('chat', 'outside', 'work'));
alter table runs_runs add column web boolean not null default false;
alter table runs_runs add column note text;
create index runs_artifacts_file on runs_artifacts (file_id);
