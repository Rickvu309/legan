alter table runs_runs add column chats text[] not null default '{}', add column saw_chats boolean not null default false, add column read_runs text[] not null default '{}';
alter table runs_search add column clean_title boolean not null default false;
