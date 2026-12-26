create table factory_pulls (
  account_id text not null,
  order_id text not null,
  delivery text not null,
  machine text not null,
  asked_at timestamptz,
  seen_at timestamptz,
  next_at timestamptz,
  soon_until timestamptz not null,
  until timestamptz not null,
  run text,
  misses integer not null default 0,
  primary key (account_id, order_id)
);

create index factory_pulls_due on factory_pulls (next_at) where next_at is not null;
