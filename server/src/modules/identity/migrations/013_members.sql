create table identity_members (
  account_id text not null references identity_workspaces (account_id) on delete cascade,
  person_id text not null references identity_accounts (id) on delete cascade,
  role text not null check (role in ('Owner', 'Admin', 'Member', 'Guest')),
  primary key (account_id, person_id),
  constraint identity_members_one_per_workspace unique (account_id)
);

insert into identity_members (account_id, person_id, role)
select account_id, account_id, 'Owner' from identity_workspaces;
