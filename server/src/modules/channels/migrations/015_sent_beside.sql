create index channels_inbound_sent on channels_inbound (account_id, channel, (payload->>'chatId'), ((payload->>'sentAt')::bigint)) where payload->>'chatId' is not null;
