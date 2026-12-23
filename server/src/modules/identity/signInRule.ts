import type { Context } from 'hono'
import type { Env, Platform } from '../../platform/index.ts'

export type SignInRule = 'anywhere' | 'nobody' | { since: Date }
export type SignInMade = { signedInAt: Date; signedInOrigin: string | null }

export type Connection = { ended: AbortSignal; close: () => void }

const HEADER = 'x-legan-sign-in'
const CLOCKS_APART_MS = 5_000
const BEAT_MS = 15_000

export function createSignInRule({ config, db, clock, every }: Platform) {
  const open = new Set<{ since: number; openedAt: number; end: AbortController }>()
  const recorded = new Set<number>()

  async function latest(): Promise<number | null> {
    return (await db.query<{ since: Date | null }>(`select max(since) as since from identity_switches`)).rows[0]?.since?.getTime() ?? null
  }

  function endOpenedBefore(since: number) {
    for (const entry of open) if (entry.since < since) entry.end.abort()
  }

  async function read(c: Context<Env>): Promise<SignInRule> {
    if (!config.edgeSecret) return 'anywhere'
    const said = c.req.header(HEADER)
    if (said === 'anywhere') return said
    if (said === undefined) return (await latest()) === null ? 'anywhere' : 'nobody'
    const now = clock.now()
    const since = Number(/^site;since=(\d{1,15})$/.exec(said)?.[1] ?? Infinity)
    if (since > now.getTime() + CLOCKS_APART_MS) return 'nobody'
    if (!recorded.has(since)) {
      await db.query(`insert into identity_switches (since, seen_at) values ($1, $2) on conflict (since) do nothing`, [new Date(since), now])
      recorded.add(since)
    }
    endOpenedBefore(since)
    return { since: new Date(since) }
  }

  const rules = new WeakMap<Request, Promise<SignInRule>>()
  function of(c: Context<Env>): Promise<SignInRule> {
    const known = rules.get(c.req.raw)
    if (known) return known
    const rule = read(c)
    rules.set(c.req.raw, rule)
    return rule
  }

  const counts = (rule: SignInRule, made: SignInMade): boolean =>
    rule === 'anywhere' || (rule !== 'nobody' && made.signedInOrigin === config.siteOrigin && made.signedInAt > rule.since)

  async function connection(c: Context<Env>): Promise<Connection> {
    const rule = await of(c)
    const entry = { since: typeof rule === 'object' ? rule.since.getTime() : 0, openedAt: clock.now().getTime(), end: new AbortController() }
    const forget = () => void open.delete(entry)
    open.add(entry)
    entry.end.signal.addEventListener('abort', forget, { once: true })
    c.req.raw.signal.addEventListener('abort', forget, { once: true })
    if (c.req.raw.signal.aborted) forget()
    return { ended: entry.end.signal, close: forget }
  }

  async function beat() {
    if (!open.size) return
    const since = await latest()
    if (since === null) return
    for (const entry of open) if (entry.since < since && entry.openedAt <= since) entry.end.abort()
  }
  every(BEAT_MS, beat)

  return { of, counts, connection }
}

export type SignInRules = ReturnType<typeof createSignInRule>
