import type { AccountId, Db, Log, RunId, Tx } from '../../platform/index.ts'

export const WORK_CHANNEL = 'runs_work'

export type Waiter = { promise: Promise<void>; cancel(): void }

export type Wake = {
  ready(): Promise<void>
  wait(accountId: AccountId, signal: AbortSignal): Waiter
  notify(tx: Tx, accountId: AccountId): Promise<void>
}

export const EVENTS_CHANNEL = 'runs_events'

export async function tellRun(tx: Tx, run: RunId): Promise<void> {
  await tx.query('select pg_notify($1, $2)', [EVENTS_CHANNEL, run])
}

export function createWake(db: Db, log: Log): Wake {
  const waiters = new Map<string, Set<() => void>>()
  let listening: Promise<void> | null = null

  const wakeAccount = (accountId: string) => {
    for (const wake of waiters.get(accountId) ?? []) wake()
  }
  const wakeAll = () => {
    for (const accountId of waiters.keys()) wakeAccount(accountId)
  }

  return {
    ready() {
      listening ??= db
        .listen(WORK_CHANNEL, payload => (payload === null ? wakeAll() : wakeAccount(payload)))
        .then(() => undefined)
        .catch(error => {
          listening = null
          log.warn('runs.listen_failed', { error })
          throw error
        })
      return listening
    },
    wait(accountId, signal) {
      const { promise, resolve: wake } = Promise.withResolvers<void>()
      const set = waiters.get(accountId) ?? new Set()
      waiters.set(accountId, set.add(wake))
      const onAbort = () => wake()
      signal.addEventListener('abort', onAbort, { once: true })
      const cancel = () => {
        signal.removeEventListener('abort', onAbort)
        set.delete(wake)
        if (!set.size && waiters.get(accountId) === set) waiters.delete(accountId)
        wake()
      }
      return { promise: promise.finally(cancel), cancel }
    },
    async notify(tx, accountId) {
      await tx.query('select pg_notify($1, $2)', [WORK_CHANNEL, accountId])
    },
  }
}
