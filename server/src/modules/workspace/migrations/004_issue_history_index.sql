create index workspace_changes_issues on workspace_changes (account_id, id, seq desc) where collection = 'issues';
