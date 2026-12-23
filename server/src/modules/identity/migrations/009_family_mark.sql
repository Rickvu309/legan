alter table identity_sessions add column family_mark bytea;

create index identity_sessions_family_mark on identity_sessions (family_mark) where family_mark is not null;
