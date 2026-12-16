create table workspace_records (
  account_id text not null,
  collection text not null,
  id text not null,
  data jsonb,
  rev bigint not null,
  deleted boolean not null default false,
  primary key (account_id, collection, id)
);

create table workspace_changes (
  seq bigserial primary key,
  account_id text not null,
  collection text not null,
  id text not null,
  op text not null check (op in ('put', 'patch', 'delete')),
  data jsonb,
  rev bigint not null,
  origin text not null,
  mutation_id text not null,
  created_at timestamptz not null,
  unique (account_id, mutation_id)
);

create index workspace_changes_account_seq on workspace_changes (account_id, seq);

create table workspace_mutations (
  account_id text not null,
  mutation_id text not null,
  collection text not null,
  id text not null,
  status text not null check (status in ('applied', 'conflict', 'refused')),
  reason text,
  seq bigint,
  created_at timestamptz not null,
  primary key (account_id, mutation_id)
);
