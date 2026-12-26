alter table files_files
  add column text_tries integer not null default 0,
  add column text_next_at timestamptz,
  drop constraint files_files_text_status_check,
  add constraint files_files_text_status_check check (text_status in ('pending', 'ok', 'none', 'unsupported', 'failed', 'unread'));

create index files_files_waiting on files_files (text_next_at) where text_status = 'pending' and text_next_at is not null;
