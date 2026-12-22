alter table runs_runs add column draft jsonb;
alter table runs_runs add column unchecked boolean not null default false;
alter table runs_runs add column check_rules text;
