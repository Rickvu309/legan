create function identity_member_role(workspace text, person text) returns text
language sql stable as $$
  select coalesce(
    (select role from identity_members where account_id = workspace and person_id = person),
    case when person = workspace and exists (select from identity_accounts where id = workspace)
      and not exists (select from identity_workspaces where account_id = workspace) then 'Owner' end
  )
$$;

create function identity_workspace_roles(workspace text) returns jsonb
language sql stable as $$
  select coalesce(
    (select jsonb_object_agg(person_id, role) from identity_members where account_id = workspace),
    case when identity_member_role(workspace, workspace) = 'Owner' then jsonb_build_object(workspace, 'Owner') end,
    '{}'::jsonb
  )
$$;

create function identity_observe_member_roles(name text, callback regprocedure) returns void
language plpgsql as $$
begin
  execute format('create trigger %I after insert or delete or update of role on identity_members for each row execute function %s', name, callback);
end
$$;
