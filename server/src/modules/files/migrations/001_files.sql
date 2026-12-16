create table files_files (
  id text primary key,
  account_id text not null,
  name text not null,
  kind text not null,
  content_type text not null,
  size bigint not null,
  sha256 text not null,
  source text not null check (source in ('upload', 'run', 'channel', 'export')),
  idempotency_key text,
  text_status text not null default 'pending' check (text_status in ('pending', 'ok', 'none', 'unsupported', 'failed')),
  text_lines jsonb not null default '[]',
  text_line_count integer not null default 0,
  text_truncated boolean not null default false,
  text_claimed_at timestamptz,
  created_at timestamptz not null,
  unique (account_id, idempotency_key)
);

create index files_files_account on files_files (account_id, created_at);
