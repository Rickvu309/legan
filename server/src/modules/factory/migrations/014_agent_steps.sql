alter table factory_revisions add column agent jsonb, add column text_by jsonb, add column approved jsonb;
alter table factory_versions add column agent jsonb, add column text_by jsonb, add column accepted_by text;
