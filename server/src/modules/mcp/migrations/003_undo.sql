alter table mcp_actions add column undone_at timestamptz;
create index mcp_actions_recent on mcp_actions (grant_id, done_at desc, request_id) where done_at is not null;
