alter table grants_clients add column source_hash bytea;

create index grants_clients_created on grants_clients (created_at);
