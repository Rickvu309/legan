create index files_files_never_tried on files_files (created_at) where text_status = 'pending' and text_next_at is null;
