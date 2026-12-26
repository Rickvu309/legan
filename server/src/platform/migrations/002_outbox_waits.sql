alter table platform_outbox add column waits integer not null default 0, add column claims integer not null default 0;
