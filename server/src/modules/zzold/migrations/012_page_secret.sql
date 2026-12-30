alter table identity_sign_ins add column page_hash bytea, add column session_seed bytea;

create index identity_sign_ins_page on identity_sign_ins (closed_at) where page_hash is not null;
