alter table bot_notice_people
  add column note_at smallint,
  add column note_on text,
  add column note_told timestamptz(3),
  add constraint bot_notice_people_note check (note_at between 0 and 1439);

alter table bot_notice_stops
  drop constraint bot_notice_stops_kind,
  add constraint bot_notice_stops_kind check (kind in ('needs_you', 'finished', 'failed', 'due', 'note'));
