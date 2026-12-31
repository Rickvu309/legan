alter table identity_workspaces add column shared_at timestamptz;

create function identity_remember_sharing() returns trigger language plpgsql as $$
begin
  update identity_workspaces set shared_at = now()
  where account_id = new.account_id and shared_at is null;
  return null;
end
$$;

create trigger identity_workspace_shared
after insert or update of account_id, person_id on identity_members
for each row when (new.person_id <> new.account_id)
execute function identity_remember_sharing();

do $$
declare
  expected constant bigint := 0;
  actual bigint;
begin
  select count(distinct account_id) into actual from identity_members where person_id <> account_id;
  if actual <> expected then
    raise exception 'expected % shared workspaces, found %', expected, actual;
  end if;

  update identity_workspaces w set shared_at = now()
  where exists (
    select 1 from identity_members m where m.account_id = w.account_id and m.person_id <> w.account_id
  );
end
$$;
