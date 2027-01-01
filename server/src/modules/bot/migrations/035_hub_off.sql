alter table bot_notice_people add column hub_off boolean not null default true;

alter table bot_notice_stops
  drop constraint bot_notice_stops_kind,
  add constraint bot_notice_stops_kind check (kind in ('needs_you', 'finished', 'failed', 'due', 'note', 'hub'));
