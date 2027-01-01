lock table machines_computers in exclusive mode;

alter table machines_computers
  add column audience text not null default 'person',
  add column audience_team text,
  add constraint machines_computers_audience_check check (
    (audience = 'team' and audience_team is not null and audience_team <> '')
    or (audience in ('person', 'workspace') and audience_team is null)
  );

create function machines_member_role(workspace text, person text) returns text
language sql stable as $$
  select coalesce(
    (select role from identity_members where account_id = workspace and person_id = person),
    case when person = workspace and exists (select from identity_accounts where id = workspace)
      and not exists (select from identity_workspaces where account_id = workspace) then 'Owner' end
  )
$$;

create function machines_workspace_roles(workspace text) returns jsonb
language sql stable as $$
  select coalesce(
    (select jsonb_object_agg(person_id, role) from identity_members where account_id = workspace),
    case when machines_member_role(workspace, workspace) = 'Owner' then jsonb_build_object(workspace, 'Owner') end,
    '{}'::jsonb
  )
$$;

create function machines_may_use(kind text, team text, owner text, workspace text, starter text) returns boolean
language sql stable as $$
  select case
    when starter is null or (kind = 'person' and owner <> starter) then false
    when coalesce(machines_member_role(workspace, starter), 'Guest') = 'Guest' then false
    when kind = 'team' then exists (
      select from workspace_records r where r.account_id = workspace and r.collection = 'teams' and r.id = team
        and not r.deleted and not coalesce(r.data->'archived' = 'true'::jsonb, false)
        and workspace_team_includes(r.data, workspace, starter)
    )
    else kind in ('person', 'workspace')
  end
$$;

create function machines_audience_facts(workspace text, owner text, kind text, team text, roles jsonb) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'workspace', workspace,
    'kind', kind,
    'team', case when kind = 'team' then (
      select data from workspace_records where account_id = workspace and collection = 'teams' and id = team and not deleted
    ) end,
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
begin
  perform pg_advisory_xact_lock(hashtextextended('workspace:' || workspace, 0));
  with wanted as (
    select machine || chr(31) || m.person_id as id, m.person_id as person, machines_work_view(r.data) as data
    from machines_computers c
    join workspace_records r on r.account_id = c.account_id and r.collection = 'computers' and r.id = c.id and not r.deleted
    join identity_members m on m.account_id = c.account_id and m.person_id <> coalesce(c.owner_id, c.account_id)
    where c.account_id = workspace and c.id = machine and c.revoked_at is null and c.audience <> 'person'
      and machines_may_use(c.audience, c.audience_team, coalesce(c.owner_id, c.account_id), workspace, m.person_id)
  ), gone as (
    select r.id, r.person, null::jsonb as data
    from workspace_records r where r.account_id = workspace and r.collection = 'computers' and not r.deleted
      and starts_with(r.id, machine || chr(31))
      and not exists (select from wanted w where w.id = r.id)
  ), saved as (
    insert into workspace_records as r (account_id, collection, id, person, data, rev, deleted)
    select workspace, 'computers', id, person, data, 1, data is null from (
      select * from wanted union all select * from gone
    ) changed
    on conflict (account_id, collection, id) do update set rev = r.rev + 1, data = excluded.data, deleted = excluded.deleted
    where r.data is distinct from excluded.data or r.deleted <> excluded.deleted
    returning id, person, data, rev, deleted
  )
  insert into workspace_changes (account_id, collection, id, person, data, rev, op, mutation_id, origin, created_at)
  select workspace, 'computers', id, person, data, rev, case when deleted then 'delete' else 'put' end,
    'machines:audience:' || id || ':' || rev, 'server:machines', now() from saved;
  if found then
    perform pg_notify('workspace_changes', workspace);
  end if;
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
  record_now workspace_records%rowtype := case when tg_op = 'DELETE' then old else new end;
  computer text;
begin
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

create trigger machines_computer_record_changed
  after insert or update of data, deleted on workspace_records
  for each row when (new.collection in ('teams', 'computers'))
  execute function machines_computer_record_changed();

create trigger machines_computer_record_removed
  after delete on workspace_records
  for each row when (old.collection in ('teams', 'computers'))
  execute function machines_computer_record_changed();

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

create trigger machines_computer_membership_changed
  after insert or delete or update of role on identity_members
  for each row execute function machines_computer_membership_changed();

alter table machines_grants add column started_by text;
