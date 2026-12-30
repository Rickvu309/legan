create index runs_runs_files on runs_runs using gin ((
  jsonb_path_query_array(inputs, '$[*].fileId') || jsonb_path_query_array(result_files, '$[*].fileId')
));
