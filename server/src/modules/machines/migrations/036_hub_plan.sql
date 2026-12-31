lock table machines_computers in exclusive mode;

create sequence machines_hub_order as integer;

alter table machines_hub_requests add column asked integer, add column answered integer;
alter table machines_hubs add column turned integer;

with moments as (
  select 'asked' as what, machine_id, action, asked_at as at from machines_hub_requests
  union all select 'answered', machine_id, action, answered_at from machines_hub_requests where answered_at is not null
  union all select 'turned', machine_id, null, turned_at from machines_hubs where turned_at is not null
), placed as (
  select what, machine_id, action, nextval('machines_hub_order')::int as n from (select * from moments order by at, machine_id, what offset 0) sorted
), requests as (
  update machines_hub_requests r set asked = (select n from placed where what = 'asked' and machine_id = r.machine_id and action = r.action),
    answered = (select n from placed where what = 'answered' and machine_id = r.machine_id and action = r.action)
)
update machines_hubs h set turned = placed.n from placed where placed.what = 'turned' and placed.machine_id = h.machine_id;

alter table machines_hub_requests alter column asked set default nextval('machines_hub_order'), alter column asked set not null;

create table machines_hub_plans (
  id text primary key,
  account_id text not null,
  person text not null,
  hub_id text not null references machines_computers (id) on delete cascade,
  asked_at timestamptz not null,
  press integer not null default nextval('machines_hub_order'),
  on_from integer,
  request text,
  hub_tried text,
  tries integer not null default 0,
  hub_off boolean not null default false,
  shown jsonb,
  unique (account_id, person)
);

create table machines_hub_plan_computers (
  plan_id text not null references machines_hub_plans (id) on delete cascade,
  machine_id text not null references machines_computers (id) on delete cascade,
  account_id text not null,
  join_id text,
  seen_join text,
  tried text,
  again boolean not null default false,
  stays_out boolean not null default false,
  primary key (plan_id, machine_id)
);

create table machines_hub_taken_out (
  machine_id text not null references machines_computers (id) on delete cascade,
  hub_id text not null references machines_computers (id) on delete cascade,
  account_id text not null,
  primary key (machine_id, hub_id)
);
