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
