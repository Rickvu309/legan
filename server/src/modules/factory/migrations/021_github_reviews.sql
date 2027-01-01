create table factory_github_reviews (
  account_id text not null,
  order_id text not null,
  review text not null,
  picked jsonb not null,
  primary key (account_id, review)
);
