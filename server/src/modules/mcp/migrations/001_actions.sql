create table mcp_actions (
  grant_id text not null,
  request_id text not null,
  account_id text not null,
  person_id text not null,
  tool text not null,
  given_hash bytea not null check (octet_length(given_hash) = 32),
  attempt integer not null default 1,
  started_at timestamptz not null default clock_timestamp(),
  held_until timestamptz,
  parts jsonb not null default '[]' check (jsonb_typeof(parts) = 'array'),
  outcome jsonb,
  done_at timestamptz,
  primary key (grant_id, request_id),
  check ((outcome is null) = (done_at is null)),
  check (held_until is null or done_at is null),
  check (outcome is null or parts = '[]')
);

create index mcp_actions_account on mcp_actions (account_id, person_id);
create index mcp_actions_started on mcp_actions (started_at);
