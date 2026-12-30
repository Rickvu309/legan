create table grants_clients (
  id text primary key,
  name text,
  redirect_uris text[] not null,
  created_at timestamptz not null
);

create table grants_asks (
  ask_hash bytea primary key,
  client_id text not null,
  agent text not null,
  redirect_uri text not null,
  resource text not null,
  challenge bytea not null check (octet_length(challenge) = 32),
  level text not null check (level in ('read', 'suggest', 'act', 'full')),
  state text,
  account_id text,
  person_id text,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  answered_at timestamptz,
  check ((account_id is null) = (person_id is null))
);

create index grants_asks_account on grants_asks (account_id) where account_id is not null;
create index grants_asks_expires on grants_asks (expires_at);

create table grants_grants (
  id text primary key,
  account_id text not null,
  person_id text not null,
  client_id text not null,
  agent text not null,
  resource text not null,
  level text not null check (level in ('read', 'suggest', 'act', 'full')),
  projects text[],
  repositories text[],
  generation integer not null default 0,
  created_at timestamptz not null,
  connected_at timestamptz,
  rotated_at timestamptz,
  used_at timestamptz,
  ended_at timestamptz,
  check ((generation = 0) = (connected_at is null))
);

create index grants_grants_account on grants_grants (account_id, person_id);
create index grants_grants_unused on grants_grants (created_at) where connected_at is null;

create table grants_codes (
  code_hash bytea primary key,
  grant_id text not null unique references grants_grants (id) on delete cascade,
  account_id text not null,
  redirect_uri text not null,
  challenge bytea not null check (octet_length(challenge) = 32),
  expires_at timestamptz not null
);

create index grants_codes_account on grants_codes (account_id);

create table grants_tokens (
  token_hash bytea primary key,
  grant_id text not null references grants_grants (id) on delete cascade,
  account_id text not null,
  kind text not null check (kind in ('access', 'refresh')),
  generation integer not null,
  expires_at timestamptz not null,
  replaced_at timestamptz
);

create index grants_tokens_grant on grants_tokens (grant_id);
create index grants_tokens_account on grants_tokens (account_id);
create index grants_tokens_expires on grants_tokens (expires_at);
