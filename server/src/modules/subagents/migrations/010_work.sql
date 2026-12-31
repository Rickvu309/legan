alter table subagents_asks add column kind text not null default 'ask', add constraint subagents_asks_kind check (kind in ('ask', 'work'));
