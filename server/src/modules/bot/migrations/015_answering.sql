create function bot_turns_changed() returns trigger language plpgsql as $$
begin
  perform pg_notify('bot_entries', new.account_id || ' turn');
  return null;
end $$;

create trigger bot_turns_added after insert on bot_turns
  for each row execute function bot_turns_changed();
create trigger bot_turns_moved after update on bot_turns
  for each row when ((old.state, old.held_by) is distinct from (new.state, new.held_by)) execute function bot_turns_changed();
