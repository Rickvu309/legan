alter table channels_telegram_bots
  add column updates smallint not null default 1,
  add column old_secret_hash text,
  add column look_at timestamptz;
