lock table machines_computers in exclusive mode;

alter table machines_hub_joins add column place text not null default 'current' check (place in ('current', 'next', 'leaving'));
alter table machines_hub_joins add column go boolean not null default false check (not go or place = 'next');
alter table machines_hub_joins drop constraint machines_hub_joins_caller_id_key;
alter table machines_hub_joins add constraint machines_hub_joins_caller_place unique (caller_id, place);

alter table machines_hubs add column turn bigint;
alter table machines_hub_requests add column kept boolean not null default false;
alter table machines_hub_requests add column turn bigint;

alter table machines_hub_plans add column from_id text references machines_computers (id) on delete set null;
alter table machines_hub_plans add column accounts jsonb not null default '{}';
alter table machines_hub_plans add column turns_off boolean not null default true;
alter table machines_hub_plans add column hurry boolean not null default false;
alter table machines_hub_plans add column off_request text;
alter table machines_hub_plans add column goes boolean not null default false;
alter table machines_hub_plans add column ended_at timestamptz;
alter table machines_hub_plans add column followed boolean not null default false;
alter table machines_hub_plans add column back boolean not null default false;
alter table machines_hub_plans add column kept jsonb;
alter table machines_hub_plans add column rest jsonb;
alter table machines_hub_plan_computers add column moved boolean not null default false;

create table machines_hub_asks (
  hub_id text not null references machines_computers (id) on delete cascade,
  agent text not null,
  account_id text not null,
  since timestamptz not null,
  work text[] not null,
  already text[] not null default '{}',
  primary key (hub_id, agent)
);
