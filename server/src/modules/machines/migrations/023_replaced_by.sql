alter table machines_computers add column replaced_by text;
create index machines_computers_replaced_by on machines_computers (replaced_by) where replaced_by is not null;
