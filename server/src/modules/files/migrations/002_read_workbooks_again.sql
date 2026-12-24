update files_files
set idempotency_key = null
where source = 'export'
  and idempotency_key in (select 'runs:text:' || id from files_files where kind = 'xlsx');

update files_files
set text_status = 'pending', text_lines = '[]', text_line_count = 0, text_truncated = false, text_claimed_at = null
where kind = 'xlsx' and text_status in ('ok', 'none');
