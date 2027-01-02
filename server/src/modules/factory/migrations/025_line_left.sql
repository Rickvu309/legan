create table factory_line_left (
  account_id text not null,
  press text not null,
  work_order text not null,
  left_by text,
  why jsonb,
  at timestamptz not null,
  primary key (account_id, press, work_order)
);
create index factory_line_left_by on factory_line_left (left_by);
