alter table machines_hubs add column limits jsonb not null default '[]';

alter table machines_hub_uses add column limited jsonb;

alter table machines_hubs add column ended jsonb not null default '{}';
