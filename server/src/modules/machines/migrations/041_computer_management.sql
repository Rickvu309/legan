lock table machines_computers in exclusive mode;

alter table machines_computers
  add column audience_request text,
  add column audience_requested_at timestamptz,
  add column plan_person_id text,
  add constraint machines_computers_audience_request_check check (
    audience_request is null or (audience_requested_at is not null and audience = 'person')
  );
