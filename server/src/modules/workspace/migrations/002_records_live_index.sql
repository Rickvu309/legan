create index workspace_records_live on workspace_records (account_id, collection, id) where not deleted;
