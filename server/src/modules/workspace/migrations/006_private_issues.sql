create index workspace_changes_private_issues on workspace_changes (account_id) where collection = 'issues' and coalesce(data ->> 'importedPrivate', 'false') <> 'false';
