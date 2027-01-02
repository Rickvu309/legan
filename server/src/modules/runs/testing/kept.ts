import type { AccountId, Platform, Queryable, RunId } from '../../../platform/index.ts'
import { untilWaiting } from '../../../platform/testing/index.ts'

export async function whileWaiting<T>(platform: Pick<Platform, 'db'>, run: string, start: () => Promise<T>, meanwhile: () => Promise<unknown>): Promise<T> {
  const { started } = await platform.db.tx(async tx => {
    await tx.query('select 1 from runs_runs where id = $1 for update', [run])
    const work = start()
    await untilWaiting(platform, 1)
    await meanwhile()
    return { started: work }
  })
  return started
}

export const forgetEnds = async (db: Queryable): Promise<void> => {
  await db.query("delete from runs_events where type = 'done'")
}

export const forgetRuns = async (db: Queryable): Promise<void> => {
  await db.query('delete from runs_events')
  await db.query('delete from runs_runs')
}

export const keptEvents = async (db: Queryable, runId: string): Promise<string[]> =>
  (await db.query<{ type: string }>('select type from runs_events where run_id = $1 order by seq', [runId])).rows.map(({ type }) => type)

type Kept = { id: RunId; person: AccountId | null; state: string; reason: string | null; error: string | null }

export const keptJobs = async (db: Queryable, account: AccountId, action: string): Promise<Kept[]> =>
  (await db.query<Kept>("select id, started_by as person, state, reason, error from runs_runs where account_id = $1 and work->>'action' = $2 order by n", [account, action])).rows

export const keptRuns = async (db: Queryable): Promise<{ row: string }[]> =>
  (await db.query<{ row: string }>('select to_jsonb(x)::text as row from runs_runs x order by 1')).rows

export const setStarter = async (db: Queryable, account: AccountId, person: AccountId | null, match: { build?: boolean; order?: string; id?: RunId } = {}): Promise<void> => {
  await db.query("update runs_runs set started_by = $2 where account_id = $1 and (not $3 or work->>'action' = 'build') and ($4::text is null or work->>'order' = $4) and ($5::text is null or id = $5)", [account, person, !!match.build, match.order ?? null, match.id ?? null])
}

export const loseRun = async (db: Queryable, run: RunId): Promise<void> => {
  await db.query("update runs_runs set state = 'lost', lost_while = 'running', lease_hash = 'x', stop_requested_at = null where id = $1", [run])
}

export const setHeld = async (db: Queryable, run: RunId, { outside, web }: { outside: boolean; web: boolean }): Promise<void> => {
  await db.query('update runs_runs set mode = $2, web = $3 where id = $1', [run, outside ? 'outside' : 'work', web])
}

export const setReason = async (db: Queryable, run: RunId, reason: string): Promise<void> => {
  await db.query('update runs_runs set reason = $2 where id = $1', [run, reason])
}

export const setKind = async (db: Queryable, run: RunId, kind: string): Promise<void> => {
  await db.query('update runs_runs set kind = $2 where id = $1', [run, kind])
}

export async function whileItStarts<T>(platform: Pick<Platform, 'db'>, run: string, press: () => Promise<T>): Promise<T> {
  const { pressed } = await platform.db.tx(async tx => {
    await tx.query('select 1 from runs_runs where id = $1 for update', [run])
    const work = press()
    await untilWaiting(platform, 1)
    await tx.query("update runs_runs set state = 'running', claimed_by = machine_id where id = $1", [run])
    return { pressed: work }
  })
  return pressed
}

export const keptPlace = async (db: Queryable, run: RunId): Promise<{ factory: object | null; project: string | null; person: AccountId | null; kind: string } | undefined> =>
  (await db.query<{ factory: object | null; project: string | null; person: AccountId | null; kind: string }>('select factory, project_id as project, started_by as person, kind from runs_runs where id = $1', [run])).rows[0]
