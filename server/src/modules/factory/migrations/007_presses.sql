create table factory_presses (
  account_id text not null,
  id text not null,
  project text not null,
  who text not null,
  pick jsonb,
  orders jsonb not null,
  waiting jsonb not null,
  created_at timestamptz not null,
  ended_at timestamptz,
  primary key (account_id, id)
);

create index factory_presses_open on factory_presses (account_id) where ended_at is null;
