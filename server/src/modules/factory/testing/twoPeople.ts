import assert from 'node:assert/strict'
import type { WorkCheck, WorkSpec } from '../../../../../shared/index.ts'
import { newId, type AccountId, type RunId } from '../../../platform/index.ts'
import type { TestPlatformOptions } from '../../../platform/testing/index.ts'
import { ownedBy } from '../../machines/testing/install.ts'
import { evidence, setupBuilds } from './builds.ts'

type Bench = Pick<Awaited<ReturnType<typeof setupBuilds>>, 'platform' | 'person' | 'desk' | 'machines' | 'records' | 'settle'>
type Answer = { status: number; body: object }
type Kept = { id: RunId; person: AccountId | null; state: string; reason: string | null; error: string | null }

export const somebodyElse = (): AccountId => newId('acct')

export const giveDeskTo = async (s: Bench, who: AccountId | null, machine = s.desk.machineId): Promise<void> => void (await ownedBy(s.platform.db, machine, who))

export const removeDesk = (s: Bench) => s.settle(s.machines.revoke(s.person.accountId, s.desk.machineId))

export const jobsOf = async (s: Bench, action: WorkSpec['action']): Promise<Kept[]> =>
  (await s.platform.db.query<Kept>("select id, started_by as person, state, reason, error from runs_runs where account_id = $1 and work->>'action' = $2 order by n", [s.person.accountId, action])).rows

export const saidBy = ({ status, body }: Answer) => {
  const { error } = body as { error?: { code: string; message: string } }
  return { status, code: error?.code ?? null, message: error?.message ?? null }
}

export async function everythingOf({ platform, records, person }: Bench) {
  const tables = ['runs_runs', 'factory_attempts', 'factory_presses', 'factory_pulls', 'factory_compares', 'factory_test_jobs']
  const rows = await Promise.all(tables.map(async table => (await platform.db.query<{ row: string }>(`select to_jsonb(x)::text as row from ${table} x order by 1`)).rows))
  return { rows, records: (await records.snapshot(person.accountId)).records }
}

export async function theirsAndGone<S extends Bench, A>(make: () => Promise<S>, ask: (s: S) => Promise<A>): Promise<{ theirs: A; gone: A; bench: S }> {
  const [bench, other] = [await make(), await make()]
  await giveDeskTo(bench, somebodyElse())
  await removeDesk(other)
  return { theirs: await ask(bench), gone: await ask(other), bench }
}

export async function setupBuilt(options: TestPlatformOptions = {}) {
  const s = await setupBuilds({}, options)
  assert.equal((await s.press('built')).status, 200)
  const [build] = await s.desk.claim()
  assert.ok(build?.work?.action === 'build')
  const waits: WorkCheck = { name: 'Tests', command: 'npm test', status: 'not_run', exitCode: null, durationMs: null, log: null, reason: 'It needs the internet.', online: true }
  assert.equal(await s.desk.report(build, [{ seq: 1, type: 'done', text: 'Built.', evidence: evidence({ branch: build.work.branch ?? '', checks: [waits] }) }]), 200)
  return { ...s, build, attemptId: `${s.id}:1` }
}
