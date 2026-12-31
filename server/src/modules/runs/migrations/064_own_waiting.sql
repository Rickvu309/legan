alter table runs_waiting add column sent jsonb;
alter table runs_waiting add column paused_at timestamptz;
alter table runs_waiting add column place bigint;
alter table runs_waiting add column said text;
create index runs_waiting_own on runs_waiting (account_id, session_id) where from_session is null and state in ('waiting', 'refused');
create index runs_waiting_kept on runs_waiting (id) where from_session is null and sent is not null;
