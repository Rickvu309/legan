create table identity_workspaces (
  account_id text primary key references identity_accounts (id) on delete cascade,
  slug text not null unique,
  name text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create table identity_slugs (
  slug text primary key,
  account_id text not null,
  created_at timestamptz not null
);

create index identity_slugs_account on identity_slugs (account_id);
