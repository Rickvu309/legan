import type { AccountId } from '../../platform/index.ts'

type Join = <T>(accountId: AccountId, key: string, work: () => Promise<T>) => Promise<T>

export function createJoined(): Join {
  const running = new Map<string, Promise<unknown>>()
  return <T>(accountId: AccountId, key: string, work: () => Promise<T>) => {
    const name = `${accountId}:${key}`
    const first = running.get(name)
    if (first) return first as Promise<T>
    const own = work().finally(() => running.delete(name))
    running.set(name, own)
    return own
  }
}
