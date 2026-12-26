create table machines_hub_unnamed (
  hub_id text not null references machines_computers (id) on delete cascade,
  caller text not null,
  account_id text not null,
  primary key (hub_id, caller)
);
