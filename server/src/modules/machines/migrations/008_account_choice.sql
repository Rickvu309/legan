alter table machines_accounts add column choice text not null default 'on' check (choice in ('on', 'off', 'asks'));
alter table machines_accounts add column version integer not null default 1;
update machines_accounts set connected = coalesce(detected, connected), connected_at = coalesce(connected_at, checked_at);
