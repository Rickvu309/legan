lock table machines_computers in exclusive mode;

create table machines_tailscale_sign_ins (
  machine_id text primary key references machines_computers (id) on delete cascade,
  account_id text not null,
  request text not null,
  step text not null,
  reason text,
  link text,
  ends_at timestamptz not null,
  check (step = 'link' or link is null),
  check ((step = 'failed') = (reason is not null))
);
