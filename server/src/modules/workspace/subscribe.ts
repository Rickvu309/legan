import type { AccountId, Db, Log } from '../../platform/index.ts'
import { CHANNEL } from './mutate.ts'

export function createSubscriptions(db: Db, log: Log) {
  const byAccount = new Map<string, Set<() => void>>()
  let listening: Promise<unknown> | null = null
  let total = 0

  const call = (fn: () => void) => {
    try {
      fn()
    } catch (error) {
      log.error('workspace.listener_failed', { error })
    }
  }
  const onNotify = (payload: string | null) => {
    if (payload === null) {
      for (const set of byAccount.values()) for (const fn of set) call(fn)
      return
    }
    for (const fn of byAccount.get(payload) ?? []) call(fn)
  }

  async function subscribe(accountId: AccountId, onChange: () => void): Promise<() => void> {
    if (!listening) {
      listening = db.listen(CHANNEL, onNotify)
      listening.catch(() => {
        listening = null
      })
    }
    await listening
    const entry = () => onChange()
    let set = byAccount.get(accountId)
    if (!set) byAccount.set(accountId, (set = new Set()))
    set.add(entry)
    total++
    let done = false
    return () => {
      if (done) return
      done = true
      total--
      set.delete(entry)
      if (!set.size && byAccount.get(accountId) === set) byAccount.delete(accountId)
    }
  }

  return { subscribe, count: () => total }
}
