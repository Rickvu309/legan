create index workspace_changes_store_values on workspace_changes (account_id, id, seq desc) where collection = 'storeValues';
