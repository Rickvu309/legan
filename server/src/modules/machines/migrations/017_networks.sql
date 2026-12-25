create table machines_networks (
  machine_id text primary key references machines_computers (id) on delete cascade,
  facts jsonb not null
);
