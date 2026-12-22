alter table runs_runs add column streamed boolean not null default false;
update runs_runs set streamed = true where id in (select run_id from runs_events where type in ('textDelta', 'writeDelta'));
create index runs_runs_streamed on runs_runs (ended_at) where streamed and state in ('done', 'failed', 'stopped', 'waiting_input');
