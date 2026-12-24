create table machines_plan_windows (
  sign_in_id text not null references machines_accounts (id) on delete cascade,
  account_id text not null,
  window_name text not null,
  source text not null,
  used smallint not null check (used between 0 and 100),
  resets_at timestamptz,
  reported_at timestamptz not null,
  primary key (sign_in_id, window_name)
);
