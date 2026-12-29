import { forgetChoicesAndWords, joinedKeys } from './removed.ts'
import type { DeviceStorage } from './device.ts'
import { ONE_WRITER } from './device.ts'
import { namedDrafts } from './leave.ts'
import { dropKept, isBeyond, keptOn } from './onDevice.ts'

type Locks = Pick<LockManager, 'request'> | null | undefined

const ALONE_WITHIN_MS = 1000

export function leaveHere(storage: DeviceStorage, account: string, locks: Locks = globalThis.navigator?.locks) {
  const accounts = () => [account, ...joinedKeys(storage, account)]
  const counted = accounts().map(key => ({ key, rows: keptOn(storage, key, namedDrafts) }))
  const found = counted.flatMap(({ rows }) => rows)
  const removeCounted = () => {
    for (const { key, rows } of counted) dropKept(storage, key, namedDrafts, rows)
    forgetChoicesAndWords(storage, account)
  }
  return {
    items: found.flatMap(({ items }) => items.map(item => ({ ...item, stuck: true }))),
    async forget(): Promise<boolean> {
      const alone = locks?.request(ONE_WRITER, { signal: AbortSignal.timeout(ALONE_WITHIN_MS) }, removeCounted)
      await (alone ?? Promise.resolve().then(removeCounted)).catch(removeCounted)
      return accounts().some(key => isBeyond(storage, key) || keptOn(storage, key, namedDrafts).some(({ items }) => items.length > 0))
    },
  }
}
