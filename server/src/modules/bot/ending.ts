import type { AccountId, OutboxHandler } from '../../platform/index.ts'

export type DropRest = (accountId: AccountId, key: string) => Promise<void>

export const endsItsSend = <T extends { accountId: AccountId }>(handler: OutboxHandler<T>, keysOf: (payload: T) => readonly string[], dropRest: () => DropRest | null): OutboxHandler<T> => async message => {
  await handler(message)
  for (const key of keysOf(message.payload)) await dropRest()?.(message.payload.accountId, key)
}
