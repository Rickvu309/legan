create index workspace_changes_documents on workspace_changes (account_id, id, seq desc) where collection = 'documents';
