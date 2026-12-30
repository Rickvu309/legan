do $install$
begin
  if to_regclass('public.workspace_changes') is null then
    return;
  end if;
  create or replace function guard_history() returns trigger language plpgsql as $guard$
  begin
    if current_setting('legan.history_fixture', true) = 'on' then
      if tg_op = 'DELETE' then return old; end if;
      return new;
    end if;
    if tg_op = 'DELETE' and current_query() = 'with erasing(id, addresses, as_of) as (select $1::text, $2::text[], $3::timestamptz) delete from workspace_changes where account_id = (select id from erasing)' then
      return old;
    end if;
    if tg_op = 'UPDATE' then
      if (to_jsonb(new) - 'data') = (to_jsonb(old) - 'data')
        and jsonb_typeof(old.data) = 'object' and jsonb_typeof(new.data) = 'object'
        and (new.data - 'outside') = (old.data - 'outside')
        and new.data->'outside' is distinct from old.data->'outside' then
        return new;
      end if;
    end if;
    raise exception 'Workspace history is append only';
  end $guard$;
  create or replace trigger guard_history before update or delete on workspace_changes
    for each row execute function guard_history();
end $install$;
