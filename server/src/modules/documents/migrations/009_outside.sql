alter table documents_versions add column outside boolean;
update documents_versions set outside = false where run_id is null and reason not in ('agent', 'agent_not_applied');
update documents_versions set outside = false where run_id is null and reason = 'agent' and by = 'legan' and n = 1 and document_id in ('sample-memo', 'sample-deck');
create index documents_versions_unjudged on documents_versions (account_id, run_id) where outside is null;
