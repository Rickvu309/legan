alter table grants_clients add column range_hash bytea;

create index grants_grants_client on grants_grants (client_id);
create index grants_asks_client on grants_asks (client_id);
