drop index workspace_records_files;
create index workspace_records_files on workspace_records using gin ((
  jsonb_path_query_array(data, '$.files[*].fileId')
  || jsonb_path_query_array(data, '$.files[*] ? (!exists(@.fileId)).id')
  || jsonb_path_query_array(data, '$.attach[*].fileId')
  || jsonb_path_query_array(data, '$.replies[*].attach[*].fileId')
  || jsonb_path_query_array(data, '$.body[*] ? (@.type == "picture").file')
  || jsonb_path_query_array(data, '$.pictures[*].fileId')
)) where not deleted and collection in ('issues', 'projects', 'documents', 'feedback', 'testResults', 'blueprints', 'requirements', 'workOrders', 'feedbackThemes', 'factoryRevisions', 'workAttempts', 'workReviews', 'activity');
