alter table machines_computers add column owner_id text;
update machines_computers set owner_id = account_id;
alter table machines_pairing_codes add column owner_id text;
