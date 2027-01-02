alter table factory_attempts add column asked_run text, add column asked_chat text;
alter table factory_presses add column agent jsonb, add column asked_run text, add column asked_chat text;
create index factory_attempts_asked on factory_attempts (account_id, asked_chat) where asked_chat is not null;
