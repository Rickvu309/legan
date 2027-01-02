insert into identity_members (account_id, person_id, role)
select w.account_id, w.account_id, 'Owner'
from identity_workspaces w
where not exists (
  select 1 from identity_members m where m.account_id = w.account_id
);
