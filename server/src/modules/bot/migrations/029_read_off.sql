alter table bot_people add column read_off_at timestamptz(3);
alter table bot_turns add column has_read boolean;
