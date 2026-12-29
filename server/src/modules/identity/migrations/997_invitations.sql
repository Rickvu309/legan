create table identity_invitations (
  id text primary key,
  account_id text not null references identity_workspaces(account_id),
  email text not null,
  inviter text,
  role text not null check (role in ('Admin', 'Member')),
  sent_at timestamptz not null,
  expires_at timestamptz not null,
  state text not null check (state in ('open', 'accepted', 'declined', 'withdrawn', 'expired', 'revoked')),
  ended_at timestamptz,
  check ((state = 'open') = (ended_at is null)),
  check (inviter is not null or ended_at is not null)
);

create unique index identity_invitations_open on identity_invitations(account_id, email) where ended_at is null;
create index identity_invitations_address on identity_invitations(email);
create index identity_invitations_inviter on identity_invitations(inviter);
create index identity_invitations_workspace on identity_invitations(account_id, id);
create index identity_invitations_ended on identity_invitations(ended_at, id) where ended_at is not null;
