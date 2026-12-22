type Locks = Pick<LockManager, 'request' | 'query'>
type Watch = (busy: boolean) => void

const NAME = 'legan-start:'
const SETTLE_MS = 1500

let scripted: Locks | null | undefined
export const scriptLocks = (locks: Locks | null | undefined): void => { scripted = locks }
const locks = (): Locks | null => (scripted !== undefined ? scripted : (globalThis.navigator as Partial<Navigator> | undefined)?.locks ?? null)

export function holdWhileSending(id: string, sending: Promise<unknown>): void {
  locks()?.request(NAME + id, { mode: 'shared' }, () => sending.catch(() => {})).catch(() => {})
}

export async function sendingNow(): Promise<Set<string>> {
  const held = (await locks()?.query().catch(() => null))?.held ?? []
  return new Set(held.flatMap(lock => (lock.name?.startsWith(NAME) ? [lock.name.slice(NAME.length)] : [])))
}

export function watchSending(id: string, tell: Watch, settle = SETTLE_MS): void {
  const all = locks()
  if (!all) return
  void sendingNow().then(busy => {
    if (!busy.has(id)) return
    tell(true)
    return all.request(NAME + id, () => {}).then(() => { setTimeout(() => tell(false), settle) })
  }).catch(() => tell(false))
}

export async function exclusively(id: string, work: () => Promise<void>): Promise<void> {
  const all = locks()
  if (!all) return work()
  let began = false
  const run = () => { began = true; return work() }
  await all.request('legan-back:' + id, run).catch((error: unknown) => { if (began) throw error; return work() })
}
