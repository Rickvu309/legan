create table identity_accounts (
  id text primary key,
  email text not null unique,
  created_at timestamptz not null
);

create table identity_sign_ins (
  id text primary key,
  email text not null,
  client_hash bytea,
  code_hash bytea not null,
  token_hash bytea not null unique,
  tries integer not null default 0,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  closed_at timestamptz,
  closed_reason text
);

create index identity_sign_ins_email on identity_sign_ins (email, created_at desc);
create index identity_sign_ins_client on identity_sign_ins (client_hash, created_at desc) where client_hash is not null;
create index identity_sign_ins_created on identity_sign_ins (created_at);

create table identity_sessions (
  token_hash bytea primary key,
  account_id text not null references identity_accounts (id) on delete cascade,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  extended_at timestamptz not null
);

create index identity_sessions_account on identity_sessions (account_id);
create index identity_sessions_expires on identity_sessions (expires_at);
