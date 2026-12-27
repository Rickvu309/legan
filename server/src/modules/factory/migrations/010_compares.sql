create table factory_compares (
  account_id text not null,
  repository text not null,
  machine text not null,
  due_at timestamptz,
  merges integer not null default 0,
  asked integer not null default 0,
  run text,
  misses integer not null default 0,
  primary key (account_id, repository, machine)
);

create index factory_compares_due on factory_compares (due_at) where due_at is not null;
