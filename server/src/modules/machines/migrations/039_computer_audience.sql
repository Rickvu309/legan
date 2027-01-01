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

create function machines_work_view(data jsonb) returns jsonb
language sql immutable strict as $$
  select jsonb_build_object(
    'name', data->'name',
    'status', data->'status',
    'commands', data->'commands',
    'agents', coalesce((
      select jsonb_agg(jsonb_build_object('id', a->'id', 'name', a->'name', 'models', a->'models') order by ord)
      from jsonb_array_elements(case when jsonb_typeof(data->'agents') = 'array' then data->'agents' else '[]'::jsonb end)
        with ordinality as agent(a, ord)
      where not a ? 'problem'
    ), '[]'::jsonb)
  )
$$;

create function machines_share_computer(workspace text, machine text) returns void
language plpgsql as $$
declare
  projected jsonb;
  people text[];
begin
  perform workspace_lock_records(workspace);
  select machines_work_view(workspace_record_data(workspace, 'computers', machine)), array(
    select person from jsonb_object_keys(identity_workspace_roles(workspace)) as member(person)
    where person <> coalesce(c.owner_id, c.account_id)
      and machines_may_use(c.audience, c.audience_team, coalesce(c.owner_id, c.account_id), workspace, person)
  ) into projected, people
  from machines_computers c where c.account_id = workspace and c.id = machine and c.revoked_at is null and c.audience <> 'person';
  perform workspace_project_person_rows(workspace, 'computers', machine, 'machines', people, projected);
end
$$;

create function machines_computer_audience_changed() returns trigger
language plpgsql as $$
begin
  perform machines_share_computer(new.account_id, new.id);
  perform pg_notify('runs_work', new.account_id);
  return null;
end
$$;

create trigger machines_computer_audience_changed
  after update of audience, audience_team, owner_id, revoked_at on machines_computers
  for each row when (
    (old.audience <> 'person' or new.audience <> 'person')
    and (old.audience, old.audience_team, old.owner_id, old.revoked_at) is distinct from
        (new.audience, new.audience_team, new.owner_id, new.revoked_at)
  )
  execute function machines_computer_audience_changed();

create function machines_computer_record_changed() returns trigger
language plpgsql as $$
declare
  record_now record;
  computer text;
begin
  if tg_op = 'DELETE' then record_now := old; else record_now := new; end if;
  if record_now.collection = 'computers' then
    if position(chr(31) in record_now.id) = 0 and exists (
      select from machines_computers where account_id = record_now.account_id and id = record_now.id and audience <> 'person'
    ) then
      perform machines_share_computer(record_now.account_id, record_now.id);
    end if;
  elsif record_now.collection = 'teams' then
    if tg_op = 'UPDATE' and (old.data, old.deleted) is not distinct from (new.data, new.deleted) then return null; end if;
    for computer in select id from machines_computers where account_id = record_now.account_id and audience_team = record_now.id and revoked_at is null
    loop
      perform machines_share_computer(record_now.account_id, computer);
    end loop;
    if found then perform pg_notify('runs_work', record_now.account_id); end if;
  end if;
  return null;
end
$$;

select workspace_observe_records('machines_computer_record_changed', array['teams', 'computers'], 'machines_computer_record_changed()');

create function machines_computer_membership_changed() returns trigger
language plpgsql as $$
declare
  workspace text := case when tg_op = 'DELETE' then old.account_id else new.account_id end;
  computer text;
begin
  for computer in select id from machines_computers where account_id = workspace and audience <> 'person' and revoked_at is null
  loop
    perform machines_share_computer(workspace, computer);
  end loop;
  if found then perform pg_notify('runs_work', workspace); end if;
  return null;
end
$$;

select identity_observe_member_roles('machines_computer_membership_changed', 'machines_computer_membership_changed()');

alter table machines_grants add column started_by text;
