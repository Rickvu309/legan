alter table machines_hubs add column removed text[] not null default '{}';

create table machines_hub_uses (
  machine_id text primary key references machines_computers (id) on delete cascade,
  account_id text not null,
  mark text not null,
  name text,
  state text not null check (state in ('answers', 'refused', 'silent')),
  forms jsonb not null default '[]'
);

create index machines_hub_uses_account on machines_hub_uses (account_id);

create table machines_hub_used (
  machine_id text not null references machines_computers (id) on delete cascade,
  account_id text not null,
  mark text not null,
  day date not null,
  ledger text not null,
  model text not null,
  kind text not null default '',
  name text,
  fresh bigint not null check (fresh >= 0),
  cached bigint not null check (cached >= 0),
  written bigint not null check (written >= 0),
  output bigint not null check (output >= 0),
  requests bigint not null check (requests >= 0),
  not_counted bigint not null check (not_counted >= 0),
  primary key (machine_id, day, mark, ledger, model, kind)
);
