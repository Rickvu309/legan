create function workspace_team_includes(team jsonb, workspace text, person text) returns boolean
language sql immutable as $$
  select case
    when jsonb_typeof(team->'members') = 'array'
      and (not team ? 'access' or team->>'access' in ('open', 'invite', 'private'))
    then not exists (
      select 1 from jsonb_array_elements(team->'members') member
      where jsonb_typeof(member) <> 'string' or btrim(member #>> '{}', U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') = ''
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
