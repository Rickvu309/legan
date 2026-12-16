alter table machines_computers add column shown jsonb;
alter table machines_computers add column shown_rev integer not null default 0;

create index machines_computers_shown_online on machines_computers (last_seen_at) where revoked_at is null and shown->>'status' = 'online';
