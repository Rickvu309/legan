import { createHash } from 'node:crypto'
import { ToolRefused, type ModuleHandle, type Platform, type Tx } from '../../platform/index.ts'
import type { Grant } from '../grants/index.ts'
import { checked, joined } from './outcome.ts'
import type { Outcome, WriteTool } from './types.ts'

type Asked = {
  grant: Pick<Grant, 'id' | 'workspace' | 'person'>
  tool: Pick<WriteTool, 'name' | 'facts'>
  requestId: string
  given: object
  allowed(tx: Tx, by: 'look' | 'hold'): Promise<unknown>
}

type Finished = { part: string; records: Outcome['records'] }

export type Run = {
  finished: readonly Finished[]
  still(tx: Tx): Promise<void>
  part(tx: Tx, name: string, records: Outcome['records']): Promise<void>
  done(tx: Tx, outcome: Outcome): Promise<void>
}

export type ActionLog = {
  once(asked: Asked, write: (run: Run) => Promise<unknown>): Promise<{ outcome: Outcome; isRepeat: boolean; fault?: unknown }>
  sweep(): Promise<void>
}

type Hold = { grant: Grant['id']; requestId: string; attempt: number; parts: Finished[]; outcome?: Outcome }
type Row = { given_hash: Buffer; is_held: boolean | null; outcome: Outcome | null; parts: Finished[] }

export class PartlyDone extends Error {
  readonly records: Outcome['records']
  readonly isRestKnown: boolean

  constructor(records: Outcome['records'], isRestKnown: boolean, cause: unknown) {
    super('A part of a write was saved and a later part was not, or nobody can tell.', { cause })
    this.records = records
    this.isRestKnown = isRestKnown
  }
}

const RENEW_EVERY_MS = 10_000
const LET_GO_MS = 2000
const HELD = "interval '30 seconds'"
const LONGEST = "interval '10 minutes'"
const KEPT = "interval '90 days'"

const RUNNING = 'This call is still running. Send it again with the same request_id in a few seconds to hear how it ended.'
const OTHER_CALL = 'This request_id was sent before with another call, so this call did nothing. First read whether the change you want is already there. Only if it is missing, send this call with a new request_id.'

const inOrder = (_key: string, value: unknown): unknown =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1))) : value

const hashOf = ({ grant, tool, given }: Asked): Buffer =>
  createHash('sha256').update(JSON.stringify(['legan.mcp.action', 1, grant.id, tool.name, given], inOrder)).digest()

async function placeOf(tx: Tx, asked: Asked, by: 'look' | 'hold'): Promise<{ outcome: Outcome } | 'free'> {
  await asked.allowed(tx, by)
  const { rows: [row] } = await tx.query<Row>('select given_hash, held_until > clock_timestamp() as is_held, outcome from mcp_actions where grant_id = $1 and request_id = $2', [asked.grant.id, asked.requestId])
  if (!row) return 'free'
  if (!row.given_hash.equals(hashOf(asked))) throw new ToolRefused(OTHER_CALL)
  if (row.outcome) return { outcome: row.outcome }
  if (row.is_held) throw new ToolRefused(RUNNING)
  return 'free'
}

export function createActionLog({ db, log: notes, every }: Pick<Platform, 'db' | 'log' | 'every'>): ActionLog {
  const running = new Set<Hold>()

  const claim = (asked: Asked) => db.tx(async tx => {
    const place = await placeOf(tx, asked, 'hold')
    if (place !== 'free') return place
    const { grant: { id, workspace, person }, requestId, tool } = asked
    const { rows: [row] } = await tx.query<{ attempt: number; parts: Finished[] }>(
      `insert into mcp_actions (grant_id, request_id, account_id, person_id, tool, given_hash, held_until) values ($1, $2, $3, $4, $5, $6, clock_timestamp() + ${HELD})
       on conflict (grant_id, request_id) do update set attempt = mcp_actions.attempt + 1, started_at = excluded.started_at, held_until = excluded.held_until
       returning attempt, parts`,
      [id, requestId, workspace, person, tool.name, hashOf(asked)],
    )
    const hold: Hold = { grant: id, requestId, attempt: row!.attempt, parts: row!.parts }
    return { hold }
  })

  const runOf = (hold: Hold, { tool }: Asked): Run => {
    const { grant, requestId, attempt } = hold
    const check = (outcome: Outcome) => checked(outcome, tool.facts)
    return {
      finished: [...hold.parts],
      async still(tx) {
        const { rowCount } = await tx.query('select 1 from mcp_actions where grant_id = $1 and request_id = $2 and attempt = $3 and done_at is null', [grant, requestId, attempt])
        if (!rowCount) throw new ToolRefused(RUNNING)
      },
      async part(tx, name, given) {
        const { records } = check({ records: given, facts: {} })
        const { rowCount } = await tx.query(
          'update mcp_actions set parts = parts || jsonb_build_array($4::jsonb) where grant_id = $1 and request_id = $2 and attempt = $3 and done_at is null',
          [grant, requestId, attempt, JSON.stringify({ part: name, records })],
        )
        if (!rowCount) throw new ToolRefused(RUNNING)
        tx.afterCommit(() => void hold.parts.push({ part: name, records }))
      },
      async done(tx, given) {
        const outcome = check(given)
        const { rowCount } = await tx.query(
          `update mcp_actions set outcome = $4, parts = '[]', done_at = clock_timestamp(), held_until = null where grant_id = $1 and request_id = $2 and attempt = $3 and done_at is null`,
          [grant, requestId, attempt, JSON.stringify(outcome)],
        )
        if (!rowCount) throw new ToolRefused(RUNNING)
        tx.afterCommit(() => {
          hold.outcome = outcome
        })
      },
    }
  }

  async function letGo({ grant, requestId, attempt, parts }: Hold): Promise<(Pick<Row, 'outcome' | 'parts'> & { isKnown: boolean }) | 'taken'> {
    try {
      const { rows: [row] } = await db.endingAt(performance.now() + LET_GO_MS, () => db.query<Pick<Row, 'outcome' | 'parts'>>(
        'update mcp_actions set held_until = null where grant_id = $1 and request_id = $2 and (done_at is not null or attempt = $3) returning outcome, parts',
        [grant, requestId, attempt],
      ))
      return row ? { ...row, isKnown: true } : 'taken'
    } catch (error) {
      notes.warn('mcp.hold_not_ended', { connection: grant, error })
      return { outcome: null, parts, isKnown: false }
    }
  }

  every(RENEW_EVERY_MS, async () => {
    if (!running.size) return
    const holds = [...running]
    await db.query(
      `update mcp_actions a set held_until = clock_timestamp() + ${HELD} from (
         select k.grant_id, k.request_id from mcp_actions k
         join unnest($1::text[], $2::text[], $3::integer[]) h(grant_id, request_id, attempt) using (grant_id, request_id, attempt)
         where k.held_until is not null and k.started_at > clock_timestamp() - ${LONGEST} for no key update of k skip locked
       ) held where a.grant_id = held.grant_id and a.request_id = held.request_id`,
      [holds.map(hold => hold.grant), holds.map(hold => hold.requestId), holds.map(hold => hold.attempt)],
    )
  })

  return {
    async once(asked, write) {
      const seen = await db.tx(tx => placeOf(tx, asked, 'look'))
      const place = seen === 'free' ? await claim(asked) : seen
      if ('outcome' in place) return { outcome: place.outcome, isRepeat: true }
      const { hold } = place
      running.add(hold)
      try {
        await write(runOf(hold, asked)).finally(() => running.delete(hold))
        if (!hold.outcome) throw new Error(`The write tool ${asked.tool.name} ended without a word to the log.`)
        return { outcome: hold.outcome, isRepeat: false }
      } catch (error) {
        if (hold.outcome) return { outcome: hold.outcome, isRepeat: false, fault: error }
        const left = await letGo(hold)
        if (left === 'taken') throw error
        if (!left.outcome) throw left.parts.length ? new PartlyDone(left.parts.map(({ records }) => records).reduce(joined), left.isKnown, error) : error
        return { outcome: left.outcome, isRepeat: true, ...(ToolRefused.wordsFor(error) === null && { fault: error }) }
      }
    },

    async sweep() {
      await db.query(
        `delete from mcp_actions where (grant_id, request_id) in (
           select grant_id, request_id from mcp_actions where started_at <= clock_timestamp() - ${KEPT} for update skip locked)`,
      )
    },
  }
}

export const eraseActions: NonNullable<ModuleHandle['erase']> = { personal: { mcp_actions: { person: 'person_id' } } }
