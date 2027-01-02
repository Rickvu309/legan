create index workspace_changes_projects on workspace_changes (account_id, id, seq desc) where collection = 'projects';
