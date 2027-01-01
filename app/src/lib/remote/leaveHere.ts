import { forgetChoicesAndWords, joinedKeys } from './removed.ts'
import type { DeviceStorage } from './device.ts'
import { EXIT, keysOf, ONE_WRITER } from './device.ts'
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
    found,
    items: found.flatMap(({ items }) => items.map(item => ({ ...item, stuck: true }))),
    async forget(): Promise<boolean> {
      const alone = locks?.request(ONE_WRITER, { signal: AbortSignal.timeout(ALONE_WITHIN_MS) }, removeCounted)
      await (alone ?? Promise.resolve().then(removeCounted)).catch(removeCounted)
      return accounts().some(key => isBeyond(storage, key) || keptOn(storage, key, namedDrafts).some(({ items }) => items.length > 0))
    },
  }
}

const WEEK = 7 * 86_400_000
const digest = async (salt: string, place: string, value: string) => {
  const bytes = new TextEncoder().encode(JSON.stringify([salt, place, value]))
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).join('.')
}

export async function prepareExit(storage: DeviceStorage | null | undefined, account: string, signIn: string, here?: ReturnType<typeof leaveHere>) {
  if (!storage || !here) return null
  try {
    const salt = crypto.randomUUID()
    const key = EXIT + salt
    const prints = await Promise.all(here.found.map(({ place, value }) => digest(salt, place, value)))
    const text = JSON.stringify({ at: Date.now(), account, signIn, prints })
    storage.setItem(key, text)
    return () => { if (storage.getItem(key) === text) storage.removeItem(key) }
  } catch {
    return null
  }
}

export async function recover(storage: DeviceStorage, current: string | null | undefined) {
  for (const key of keysOf(storage).filter(key => key.startsWith(EXIT))) {
    const text = storage.getItem(key)
    if (!text) continue
    try {
      let record
      try { record = JSON.parse(text) } catch {}
      const { at, account, signIn, prints } = record ?? {}
      if (!Number.isFinite(at) || typeof signIn !== 'string' || typeof account !== 'string' || !Array.isArray(prints)) {
        if (storage.getItem(key) === text) storage.removeItem(key)
        continue
      }
      if (Date.now() - at < WEEK && current !== account) {
        if (current === undefined) continue
        const here = leaveHere(storage, account)
        const wanted = new Set(prints)
        const agreed = await Promise.all(here.found.map(async item => wanted.has(await digest(key.slice(EXIT.length), item.place, item.value))))
        if (storage.getItem(key) !== text) continue
        dropKept(storage, account, namedDrafts, here.found.filter((_, i) => agreed[i]))
      }
      if (storage.getItem(key) === text) storage.removeItem(key)
    } catch {}
  }
}
