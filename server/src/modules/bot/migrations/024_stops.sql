create table bot_notice_stops (
  token_hash text primary key,
  account_id text not null,
  kind text,
  channel text not null,
  created_at timestamptz(3) not null,
  constraint bot_notice_stops_kind check (kind in ('needs_you', 'finished', 'failed', 'due'))
);

create index bot_notice_stops_account on bot_notice_stops (account_id);
