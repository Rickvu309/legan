lock table machines_computers in exclusive mode;

create table machines_stays_on (
  machine_id text primary key references machines_computers (id) on delete cascade,
  facts jsonb not null
);
