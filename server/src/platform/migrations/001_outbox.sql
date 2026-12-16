-- Messages one module leaves for another, written in the sender's transaction and delivered after it commits.
create table platform_outbox (
  id bigserial primary key,
  topic text not null,
  key text not null,
  payload jsonb not null,
  created_at timestamptz not null,
  attempts integer not null default 0,
  next_attempt_at timestamptz not null,
  delivered_at timestamptz,
  last_error text,
  unique (topic, key)
);

create index platform_outbox_pending on platform_outbox (next_attempt_at) where delivered_at is null;
