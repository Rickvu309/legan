create function bot_entries_changed() returns trigger language plpgsql as $$
begin
  perform pg_notify('bot_entries', account_id || ' ' || case when count(*) > 20 then '*' else string_agg(id, ',') end)
    from changed group by account_id;
  return null;
end $$;

create trigger bot_entries_added after insert on bot_entries
  referencing new table as changed for each statement execute function bot_entries_changed();
create trigger bot_entries_edited after update on bot_entries
  referencing new table as changed for each statement execute function bot_entries_changed();
create trigger bot_entries_removed after delete on bot_entries
  referencing old table as changed for each statement execute function bot_entries_changed();
