import { createHash } from 'node:crypto'
import { ToolRefused, type ModuleHandle, type Platform, type Tx } from '../../platform/index.ts'
import type { Grant } from '../grants/index.ts'
import type { Outcome, WriteCall } from './types.ts'

type Asked = {
  grant: Pick<Grant, 'id' | 'workspace' | 'person'>
  tool: string
  requestId: string
  given: object
  allowed(tx: Tx, by: 'look' | 'hold'): Promise<unknown>
}

type Run = { still(tx: Tx): Promise<void>; done: WriteCall['done'] }

export type ActionLog = {
  once(asked: Asked, write: (run: Run) => Promise<Outcome>): Promise<{ outcome: Outcome; isRepeat: boolean }>
  sweep(): Promise<void>
}

type Hold = { grant: Grant['id']; requestId: string; attempt: number }
type Row = { tool: string; given_hash: Buffer; attempt: number; held_until: Date | null; outcome: Outcome | null }

const RENEW_EVERY_MS = 10_000
const HELD_MS = 30_000
const KEPT_MS = 90 * 24 * 60 * 60_000
const FACT = /^\S{1,200}$/

const RUNNING = 'This call is still running. Send it again with the same request_id in a few seconds to hear how it ended.'
const OTHER_CALL = 'This request_id already belongs to another call, so nothing was changed. Choose a new request_id for a new call.'

const inOrder = (_key: string, value: unknown): unknown =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1))) : value

const hashOf = ({ grant, tool, given }: Asked): Buffer =>
  createHash('sha256').update(JSON.stringify(['legan.mcp.action', 1, grant.id, tool, given], inOrder)).digest()

function kept(outcome: Outcome): string {
  for (const [name, fact] of Object.entries(outcome.facts)) if (typeof fact === 'string' && !FACT.test(fact)) throw new Error(`The fact ${name} of an outcome is a text. The log keeps ids, numbers and single words only.`)
  return JSON.stringify(outcome)
}

export function createActionLog({ db, clock, log: notes, every }: Pick<Platform, 'db' | 'clock' | 'log' | 'every'>): ActionLog {
  const running = new Set<Hold>()
  const heldUntil = () => new Date(clock.now().getTime() + HELD_MS)

  async function placeOf(tx: Tx, asked: Asked, by: 'look' | 'hold'): Promise<{ outcome: Outcome } | 'free'> {
    await asked.allowed(tx, by)
    const { rows: [row] } = await tx.query<Row>('select tool, given_hash, attempt, held_until, outcome from mcp_actions where grant_id = $1 and request_id = $2', [asked.grant.id, asked.requestId])
    if (!row) return 'free'
    if (row.tool !== asked.tool || !row.given_hash.equals(hashOf(asked))) throw new ToolRefused(OTHER_CALL)
    if (row.outcome) return { outcome: row.outcome }
    if (row.held_until && row.held_until > clock.now()) throw new ToolRefused(RUNNING)
    return 'free'
  }

  const claim = (asked: Asked) => db.tx(async tx => {
    const place = await placeOf(tx, asked, 'hold')
    if (place !== 'free') return place
    const { grant: { id, workspace, person }, requestId, tool } = asked
    const { rows: [row] } = await tx.query<Pick<Row, 'attempt'>>(
      `insert into mcp_actions (grant_id, request_id, account_id, person_id, tool, given_hash, started_at, held_until) values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (grant_id, request_id) do update set attempt = mcp_actions.attempt + 1, started_at = excluded.started_at, held_until = excluded.held_until
       returning attempt`,
      [id, requestId, workspace, person, tool, hashOf(asked), clock.now(), heldUntil()],
    )
    return { hold: { grant: id, requestId, attempt: row!.attempt } }
  })

  const runOf = ({ grant, requestId, attempt }: Hold): Run => ({
    async still(tx) {
      const { rowCount } = await tx.query('select 1 from mcp_actions where grant_id = $1 and request_id = $2 and attempt = $3 and done_at is null', [grant, requestId, attempt])
      if (!rowCount) throw new ToolRefused(RUNNING)
    },
    async done(tx, outcome) {
      const { rowCount } = await tx.query(
        'update mcp_actions set outcome = $4, done_at = $5, held_until = null where grant_id = $1 and request_id = $2 and attempt = $3 and done_at is null',
        [grant, requestId, attempt, kept(outcome), clock.now()],
      )
      if (!rowCount) throw new ToolRefused(RUNNING)
    },
  })

  async function settle({ grant, requestId, attempt }: Hold, outcome: Outcome | null): Promise<Outcome | null> {
    const { rows: [row] } = await db.query<Pick<Row, 'outcome'>>(
      `update mcp_actions set outcome = coalesce(outcome, $4::jsonb), done_at = case when coalesce(outcome, $4::jsonb) is not null then coalesce(done_at, $5) end, held_until = null
       where grant_id = $1 and request_id = $2 and (done_at is not null or attempt = $3) returning outcome`,
      [grant, requestId, attempt, outcome && kept(outcome), clock.now()],
    )
    return row?.outcome ?? null
  }

  async function howItEnded(hold: Hold): Promise<Outcome | null> {
    try {
      return await settle(hold, null)
    } catch (error) {
      notes.warn('mcp.hold_not_ended', { connection: hold.grant, error })
      return null
    }
  }

  every(RENEW_EVERY_MS, async () => {
    if (!running.size) return
    const holds = [...running]
    await db.query(
      `update mcp_actions a set held_until = $4 from (
         select k.grant_id, k.request_id from mcp_actions k
         join unnest($1::text[], $2::text[], $3::integer[]) h(grant_id, request_id, attempt) using (grant_id, request_id, attempt)
         where k.held_until is not null for no key update of k skip locked
       ) held where a.grant_id = held.grant_id and a.request_id = held.request_id`,
      [holds.map(hold => hold.grant), holds.map(hold => hold.requestId), holds.map(hold => hold.attempt), heldUntil()],
    )
  })

  return {
    async once(asked, write) {
      if (asked.requestId) return { outcome: await write({ still: async () => {}, done: async () => {} }), isRepeat: false }
      const seen = await db.tx(tx => placeOf(tx, asked, 'look'))
      const place = seen === 'free' ? await claim(asked) : seen
      if ('outcome' in place) return { outcome: place.outcome, isRepeat: true }
      const { hold } = place
      running.add(hold)
      try {
        const written = await write(runOf(hold)).finally(() => running.delete(hold))
        return { outcome: (await settle(hold, written)) ?? written, isRepeat: false }
      } catch (error) {
        const outcome = await howItEnded(hold)
        if (!outcome) throw error
        return { outcome, isRepeat: true }
      }
    },

    async sweep() {
      await db.query(
        `delete from mcp_actions where (grant_id, request_id) in (
           select grant_id, request_id from mcp_actions where started_at <= $1 for update skip locked)`,
        [new Date(clock.now().getTime() - KEPT_MS)],
      )
    },
  }
}

export const eraseActions: NonNullable<ModuleHandle['erase']> = { personal: { mcp_actions: { person: 'person_id' } } }
