create function workspace_team_includes(team jsonb, workspace text, person text) returns boolean
language sql immutable as $$
  select case
    when jsonb_typeof(team->'members') = 'array'
      and (not team ? 'access' or team->>'access' in ('open', 'invite', 'private'))
    then not exists (
      select 1 from jsonb_array_elements(team->'members') member
      where jsonb_typeof(member) <> 'string' or (member #>> '{}') !~ '[^[:space:]]'
    ) and (not team ? 'access' or team->>'access' = 'open' or team->'members' ? person or team->>'lead' = person
      or (person = workspace and (team->'members' ? 'mv' or team->>'lead' = 'mv')))
    else false
  end is true
$$;

create function workspace_record_data(workspace text, kind text, record_id text) returns jsonb
language sql stable as $$
  select data from workspace_records where account_id = workspace and collection = kind and id = record_id and not deleted
$$;

create function workspace_active_team_includes(workspace text, team text, person text) returns boolean
language sql stable as $$
  select not coalesce(data->'archived' = 'true'::jsonb, false) and workspace_team_includes(data, workspace, person)
  from workspace_record_data(workspace, 'teams', team) as record_data(data)
$$;

create function workspace_lock_records(workspace text) returns void
language sql volatile as $$
  select pg_advisory_xact_lock(hashtextextended('workspace:' || workspace, 0))
$$;

create function workspace_project_person_rows(workspace text, kind text, record_id text, origin text, people text[], projected jsonb) returns void
language plpgsql as $$
begin
  perform workspace_lock_records(workspace);
  with wanted as (
    select record_id || chr(31) || person as id, person, projected as data
    from unnest(people) as member(person) where projected is not null
  ), gone as (
    select r.id, r.person, null::jsonb as data
    from workspace_records r where r.account_id = workspace and r.collection = kind and not r.deleted
      and starts_with(r.id, record_id || chr(31))
      and not exists (select from wanted w where w.id = r.id)
  ), saved as (
    insert into workspace_records as r (account_id, collection, id, person, data, rev, deleted)
    select workspace, kind, id, person, data, 1, data is null from (
      select * from wanted union all select * from gone
    ) changed
    on conflict (account_id, collection, id) do update set rev = r.rev + 1, data = excluded.data, deleted = excluded.deleted
    where r.data is distinct from excluded.data or r.deleted <> excluded.deleted
    returning id, person, data, rev, deleted
  )
  insert into workspace_changes (account_id, collection, id, person, data, rev, op, mutation_id, origin, created_at)
  select workspace, kind, id, person, data, rev, case when deleted then 'delete' else 'put' end,
    origin || ':projection:' || id || ':' || rev, 'server:' || origin, now() from saved;
  if found then perform pg_notify('workspace_changes', workspace); end if;
end
$$;

create function workspace_observe_records(name text, collections text[], callback regprocedure) returns void
language plpgsql as $$
begin
  execute format('create trigger %I after insert or update of data, deleted on workspace_records
    for each row when (new.collection = any(%L::text[])) execute function %s', name, collections, callback);
  execute format('create trigger %I after delete on workspace_records
    for each row when (old.collection = any(%L::text[])) execute function %s', name || '_removed', collections, callback);
end
$$;
