alter table machines_computers add column same_as text;
create index machines_computers_same_as on machines_computers (same_as) where same_as is not null;
alter table machines_accounts add column held boolean not null default false;
alter table machines_sources add column held boolean not null default false;
