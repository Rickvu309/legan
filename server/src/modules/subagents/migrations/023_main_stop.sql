alter table subagents_starts
  add column main_stop_run text,
  add column stop_actor text check (stop_actor in ('person', 'main_agent', 'with_main'));
