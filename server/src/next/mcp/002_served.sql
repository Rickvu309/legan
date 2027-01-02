create table mcp_served (
  grant_id text not null,
  account_id text not null,
  person_id text not null,
  what text not null check (what in ('patch', 'results', 'text')),
  record_id text not null,
  version text not null,
  sign text not null,
  starts integer not null check (starts >= 0),
  ends integer not null check (ends > starts),
  total integer not null check (total >= ends),
  served_at timestamptz not null default clock_timestamp(),
  primary key (grant_id, what, record_id, version, sign, starts, ends)
);

create index mcp_served_account on mcp_served (account_id, person_id);
create index mcp_served_at on mcp_served (served_at);
