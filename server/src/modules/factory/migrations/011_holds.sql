alter table factory_attempts add column press text;

create table factory_holds (
  account_id text not null,
  id text not null,
  press text not null,
  source text not null,
  resets_at timestamptz,
  start_at timestamptz,
  freed text,
  created_at timestamptz not null,
  ended_at timestamptz,
  primary key (account_id, id)
);

create index factory_attempts_press on factory_attempts (account_id, press) where press is not null;
create index factory_holds_press on factory_holds (account_id, press);
create unique index factory_holds_open on factory_holds (account_id, press, source) where ended_at is null;
create index factory_holds_due on factory_holds (start_at) where ended_at is null and freed is null;
