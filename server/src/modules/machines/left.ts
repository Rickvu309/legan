import type { Context } from 'hono'
import { z } from 'zod'
import type { AgentId, DetectedAccount, PlansLeft } from '../../../../shared/index.ts'
import { AGENT_IDS, can } from '../../platform/agents/agentList.ts'
import type { AccountId, Env, Platform, Queryable } from '../../platform/index.ts'
import type { PageAgents } from '../../platform/pageAgents/pageAgents.ts'
import type { Part, PartContext } from './parts.ts'
import { reportedTime } from './reported-time.ts'
import { PLAN_SIGN_INS, sourceKey } from './sources.ts'
import { privatePersonSql } from './management.ts'

const SAVE_AGAIN_MS = 5 * 60_000
const OLDEST_MS = 30 * 86_400_000
const LISTED_MS = 14 * 86_400_000
const MAX_WINDOWS = 20

const windowSchema = z.object({
  agent: z.enum(AGENT_IDS),
  window: z.string().regex(/^[a-z0-9_]{1,40}$/),
  used: z.int().min(0).max(100),
  resetsAt: reportedTime.nullable().catch(null),
  agoMs: z.int().min(0).max(OLDEST_MS),
  reached: z.boolean().optional().catch(undefined),
})
type Reported = z.output<typeof windowSchema>

export function readableLeft(value: unknown): Reported[] {
  if (!Array.isArray(value)) return []
  const found = new Map<string, Reported>()
  for (const item of value.slice(0, MAX_WINDOWS)) {
    const read = windowSchema.safeParse(item)
    if (read.success) found.set(`${read.data.agent}/${read.data.window}`, read.data)
  }
  return [...found.values()]
}

type Facts = Pick<DetectedAccount, 'method' | 'mark'>
type SignIn = { id: string; version: number; agent: AgentId; facts: Facts }
type Row = SignIn & { source: string; window_name: string; used: number; resets_at: Date | null; reported_at: Date; reached: boolean | null }

const keyOf = ({ facts, ...signIn }: SignIn) => sourceKey({ ...signIn, mark: facts.mark })

const OF_ONE_MODEL = /^(?:five_hour|seven_day)_([a-z]+)$/

export const limits = (window: string, model: string | null): boolean => {
  const only = OF_ONE_MODEL.exec(window)?.[1]
  return !only || !!model?.toLowerCase().includes(only)
}

export async function fullUntil(q: Queryable, accountId: AccountId, { source, model }: { source: string; model: string | null }, now: Date): Promise<Date | null> {
  const { rows } = await q.query<{ window_name: string; resets_at: Date }>(
    `select w.window_name, w.resets_at from machines_plan_windows w join machines_accounts a on a.id = w.sign_in_id
     where w.account_id = $1 and w.source = $2 and a.choice <> 'off' and w.used >= 100 and w.resets_at > $3 order by w.resets_at desc, w.window_name`,
    [accountId, source, now],
  )
  return rows.find(row => limits(row.window_name, model))?.resets_at ?? null
}

export const createPlansLeft = ({ db, clock }: Pick<Platform, 'db' | 'clock'>) =>
  async function list(accountId: AccountId, person: AccountId, knows: PageAgents['knows'] = () => true, q: Queryable = db): Promise<PlansLeft> {
    const { rows } = await q.query<Row>(
      `select a.id, a.version, a.agent, coalesce(a.detected, a.connected) as facts, w.source, w.window_name, w.used, w.resets_at, w.reported_at, w.reached
       from machines_plan_windows w join machines_accounts a on a.id = w.sign_in_id join machines_computers c on c.id = a.machine_id
       where w.account_id = $1 and ${privatePersonSql('c')} = $3 and c.revoked_at is null and a.choice <> 'off' and w.reported_at > $2
       order by w.reported_at desc, a.id`,
      [accountId, new Date(clock.now().getTime() - LISTED_MS), person],
    )
    const plans = new Map<string, PlansLeft['plans'][number]>()
    for (const row of rows) {
      if (row.source !== keyOf(row) || !knows(row.agent)) continue
      const plan = plans.get(row.source) ?? { source: row.source, windows: [] }
      plans.set(row.source, plan)
      if (plan.windows.some(({ window }) => window === row.window_name)) continue
      plan.windows.push({ window: row.window_name, used: row.used, resetsAt: row.resets_at?.toISOString() ?? null, reportedAt: row.reported_at.toISOString(), ...(row.reached !== null && { reached: row.reached }) })
    }
    return { plans: [...plans.values()] }
  }

export function createLeft({ platform, requireReader }: PartContext, list: ReturnType<typeof createPlansLeft>, pageFor: (c: Context<Env>, reader: { workspace: AccountId; person: AccountId }) => Promise<PageAgents>): Part {
  const { clock } = platform

  return {
    async reported(tx, { machineId, accountId }, { left }) {
      if (!left.length) return
      const { rows } = await tx.query<SignIn>("select id, version, agent, detected as facts from machines_accounts where machine_id = $1 and choice <> 'off' and detected is not null", [machineId])
      const now = clock.now().getTime()
      const windows = left.flatMap(({ agent, window, used, resetsAt, agoMs, reached = null }) => {
        const signIn = rows.find(row => row.agent === agent && can(agent, 'planShare') && PLAN_SIGN_INS.has(row.facts.method) && row.facts.mark)
        return signIn ? [{ sign_in_id: signIn.id, source: keyOf(signIn), window_name: window, used, resets_at: resetsAt, reported_at: new Date(now - agoMs), reached }] : []
      })
      if (!windows.length) return
      await tx.query(
        `insert into machines_plan_windows as kept (sign_in_id, account_id, window_name, source, used, resets_at, reported_at, reached)
         select sign_in_id, $3, window_name, source, used, resets_at, reported_at, reached
         from jsonb_to_recordset($1) sent (sign_in_id text, window_name text, source text, used smallint, resets_at timestamptz, reported_at timestamptz, reached boolean)
         on conflict (sign_in_id, window_name) do update set source = excluded.source, used = excluded.used, resets_at = excluded.resets_at, reported_at = excluded.reported_at, reached = excluded.reached
         where kept.source <> excluded.source
           or (excluded.reported_at > kept.reported_at and (kept.used, kept.resets_at, kept.reached) is distinct from (excluded.used, excluded.resets_at, excluded.reached))
           or excluded.reported_at >= kept.reported_at + $2 * interval '1 millisecond'`,
        [JSON.stringify(windows), SAVE_AGAIN_MS, accountId],
      )
    },
    routes(app) {
      app.get('/machines/left', async c => {
        const reader = await requireReader(c)
        return c.json(await list(reader.workspace, reader.person, (await pageFor(c, reader)).knows))
      })
    },
  }
}
