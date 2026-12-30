create table grants_ask_tries (
  source_hash bytea,
  person_id text,
  created_at timestamptz not null
);

create index grants_ask_tries_created on grants_ask_tries (created_at);
