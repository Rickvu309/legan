alter table machines_computers add column paused_at timestamptz;
alter table machines_computers add column repos jsonb;
alter table machines_computers add column proxy jsonb;
alter table machines_computers add column commands boolean;
