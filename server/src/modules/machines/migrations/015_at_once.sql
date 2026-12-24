alter table machines_computers add column at_once smallint not null default 2 check (at_once between 1 and 4);
