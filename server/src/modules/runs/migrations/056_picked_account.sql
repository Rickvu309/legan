alter table runs_runs add column picked_account jsonb;

update runs_runs set picked_account = jsonb_build_object('source', source)
  where source_reason in ('picked', 'sent_by_hand') and source like 'asrc\_%' and (quote is null or not jsonb_path_exists(quote, '$[*].wrote'));
