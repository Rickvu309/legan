create table bot_notice_start (
  one boolean primary key default true,
  at timestamptz(3) not null,
  constraint bot_notice_start_one check (one)
);
