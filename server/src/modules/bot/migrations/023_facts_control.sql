alter table bot_facts
  add column closed_at timestamptz(3),
  add column replaced_by text references bot_facts (id) on delete set null,
  add constraint bot_facts_closed check (closed_at is not null or replaced_by is null);

create index bot_facts_replaced_by on bot_facts (replaced_by) where replaced_by is not null;

alter table bot_entries
  add column corrected_from int,
  add column corrected_chars int;

alter table bot_people
  add column remembering_paused_at timestamptz(3);
