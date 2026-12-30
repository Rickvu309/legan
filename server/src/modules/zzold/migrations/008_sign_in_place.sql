alter table identity_sessions add column signed_in_origin text;

alter table identity_sign_ins add column app text, add column next text;

create table identity_switches (
  since timestamptz primary key,
  seen_at timestamptz not null
);
