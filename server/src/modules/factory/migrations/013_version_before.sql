alter table factory_versions
  drop constraint factory_versions_reason_check,
  add constraint factory_versions_reason_check check (reason in ('saved', 'before', 'suggestion', 'undo', 'restore'));
