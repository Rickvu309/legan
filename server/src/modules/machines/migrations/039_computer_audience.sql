lock table machines_computers in exclusive mode;

alter table machines_computers
  add column audience text not null default 'person',
  add column audience_team text,
  add constraint machines_computers_audience_check check (
    (audience = 'team' and audience_team is not null and audience_team <> '')
    or (audience in ('person', 'workspace') and audience_team is null)
  );

create function machines_may_use(kind text, team text, owner text, workspace text, starter text) returns boolean
language sql stable as $$
  select case
    when starter is null or (kind = 'person' and owner <> starter) then false
    when coalesce(identity_member_role(workspace, starter), 'Guest') = 'Guest' then false
    when kind = 'team' then workspace_active_team_includes(workspace, team, starter)
    else kind in ('person', 'workspace')
  end
$$;

create function machines_audience_facts(workspace text, owner text, kind text, team text, roles jsonb) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'workspace', workspace,
    'kind', kind,
    'team', case when kind = 'team' then workspace_record_data(workspace, 'teams', team) end,
    'roles', case when kind = 'person' then jsonb_build_object(owner, roles->owner) else roles end
  )
$$;

alter table machines_grants add column started_by text;
