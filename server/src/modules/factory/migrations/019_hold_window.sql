alter table factory_holds add column window_name text;

drop index factory_holds_open;
create unique index factory_holds_open on factory_holds (account_id, press, source, coalesce(window_name, '')) where ended_at is null;
