create table identity_reader_revisions (
  account_id text not null,
  person_id text not null,
  revision uuid not null,
  primary key (account_id, person_id)
);
