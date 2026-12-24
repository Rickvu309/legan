create temporary table from_channel on commit drop as
  select account_id, id from workspace_changes where collection = 'issues' and jsonb_typeof(data -> 'source') = 'object'
  union
  select account_id, data ->> 'issue' from workspace_changes where collection = 'activity' and jsonb_typeof(data -> 'source') = 'object'
  union
  select account_id, id from workspace_records where collection = 'issues' and jsonb_typeof(data -> 'source') = 'object'
  union
  select account_id, data ->> 'issue' from workspace_records where collection = 'activity' and jsonb_typeof(data -> 'source') = 'object';

update workspace_changes c set data = c.data || '{"outside": true}'::jsonb
from from_channel f join workspace_records r on r.account_id = f.account_id and r.collection = 'issues' and r.id = f.id and r.deleted
where c.account_id = f.account_id and c.collection = 'issues' and c.id = f.id and c.data is not null;

with marked as (
  update workspace_records r set data = r.data || '{"outside": true}'::jsonb, rev = r.rev + 1
  from from_channel f
  where r.collection = 'issues' and r.account_id = f.account_id and r.id = f.id and not r.deleted and r.data is not null and r.data -> 'outside' is distinct from 'true'::jsonb
  returning r.account_id, r.id, r.data, r.rev
)
insert into workspace_changes (account_id, collection, id, op, data, rev, origin, mutation_id, created_at)
select account_id, 'issues', id, 'patch', data, rev, 'server:workspace', 'workspace:outside:' || id, now() from marked;
