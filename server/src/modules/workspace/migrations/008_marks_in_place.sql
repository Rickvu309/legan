create sequence workspace_marks;

alter table workspace_records add column mark bigint;

create index workspace_records_marked on workspace_records (account_id, mark) where mark is not null;

create function workspace_record_marked() returns trigger language plpgsql as $$
begin
  new.mark := nextval('workspace_marks');
  return new;
end $$;

create trigger workspace_records_marked before update on workspace_records
  for each row when (old.rev = new.rev and old.data is distinct from new.data) execute function workspace_record_marked();

analyze workspace_records (mark);
