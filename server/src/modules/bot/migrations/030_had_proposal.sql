alter table bot_steps add column had_proposal boolean not null default false;
update bot_steps set had_proposal = true where proposal_id is not null;
