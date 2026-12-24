alter table bot_entries
  add column own_only boolean;

alter table bot_turns
  add column own_only boolean;

alter table bot_steps
  add column proposal_id text references bot_entries (id) on delete set null,
  add column unhanded boolean not null default false;

alter table bot_turn_entries
  add column written_at timestamptz(3);

create index bot_steps_proposal on bot_steps (proposal_id) where proposal_id is not null;
