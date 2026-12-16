create table machines_pairing_codes (
  code_hash text primary key,
  account_id text not null,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  used_at timestamptz
);

create index machines_pairing_codes_account on machines_pairing_codes (account_id);

create table machines_computers (
  id text primary key,
  account_id text not null,
  name text not null,
  os text not null,
  token_hash text not null unique,
  agents jsonb not null default '[]',
  created_at timestamptz not null,
  last_seen_at timestamptz,
  revoked_at timestamptz
);

create index machines_computers_account on machines_computers (account_id) where revoked_at is null;

create table machines_pair_failures (
  client text not null,
  failed_at timestamptz not null
);

create index machines_pair_failures_client on machines_pair_failures (client, failed_at);
