alter table bot_steps add column changes text;
alter table bot_turns add column asked_change boolean;
alter table bot_entries add column workspace_id text;
