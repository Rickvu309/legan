alter table runs_waiting add column handed_at timestamptz;
alter table runs_waiting drop constraint runs_waiting_state;
alter table runs_waiting add constraint runs_waiting_state check (state in ('waiting', 'own_waiting', 'handed', 'read', 'unclear', 'started', 'refused', 'stopped'));
create index runs_waiting_in_turn on runs_waiting (run_id) where state in ('handed', 'read', 'unclear');
