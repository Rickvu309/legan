update workspace_records as fact
set data = fact.data || jsonb_build_object('project', work.data -> 'project')
from workspace_records as work
where fact.collection in ('workReviews', 'workDeliveries')
  and not fact.deleted
  and fact.data ->> 'project' is null
  and work.account_id = fact.account_id
  and work.collection = 'workOrders'
  and work.id = fact.data ->> 'order'
  and not work.deleted
  and jsonb_typeof(work.data -> 'project') = 'string'
  and work.data ->> 'project' <> '';
