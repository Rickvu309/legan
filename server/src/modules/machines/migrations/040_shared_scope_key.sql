lock table machines_computers in exclusive mode;

alter table machines_workspaces add column shared_scope_key text;
alter table machines_computers add column shared_linux boolean;
