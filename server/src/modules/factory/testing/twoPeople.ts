import assert from 'node:assert/strict'
import type { WorkCheck, WorkSpec } from '../../../../../shared/index.ts'
import { newId, type AccountId } from '../../../platform/index.ts'
import type { TestPlatformOptions } from '../../../platform/testing/index.ts'
import { fixtureMember, membersFor } from '../../identity/testing/members.ts'
import { ownedBy } from '../../machines/testing/install.ts'
import { keptJobs, keptRuns } from '../../runs/testing/kept.ts'
import { evidence, setupBuilds } from './builds.ts'

type Bench = Pick<Awaited<ReturnType<typeof setupBuilds>>, 'platform' | 'person' | 'desk' | 'machines' | 'records' | 'settle'>
type Answer = { status: number; body: object }

export const somebodyElse = (): AccountId => newId('acct')

export async function fixtureColleague({ platform, person: { accountId } }: Pick<Bench, 'platform' | 'person'>): Promise<AccountId> {
  const colleague = somebodyElse()
  await membersFor(platform.db, accountId).allowSeveral()
  await fixtureMember(platform.db, accountId, colleague)
  return colleague
}

export async function factoryMember(s: Awaited<ReturnType<typeof setupBuilds>>, existing?: AccountId) {
  const workspace = s.person.accountId
  const person = existing ?? (await s.someone('member@example.com', 'their-project')).accountId
  s.platform.config.invitesOpenFor = new Set([workspace])
  s.platform.config.factoryMembersFor = new Set([workspace])
  assert.equal((await s.call(s.person, 'POST', '/auth/workspace', { name: 'Studio' })).status, 201)
  const members = membersFor(s.platform.db, workspace)
  await members.allowSeveral()
  await members.join(person, 'Member')
  assert.equal((await s.call(s.person, 'PATCH', '/members/' + person, { factory: true })).status, 200)
  assert.equal((await s.sync(s.person, { mutationId: 'studio', collection: 'teams', id: 'studio', op: 'put', data: { name: 'Studio', access: 'open', members: [workspace] } }))?.status, 'applied')
  assert.equal((await s.sync(s.person, { mutationId: 'share', collection: 'projects', id: 'portal', op: 'patch', data: { team: 'studio' } }))?.status, 'applied')
  return person
}

export const giveDeskTo = async (s: Bench, who: AccountId | null, machine = s.desk.machineId): Promise<void> => void (await ownedBy(s.platform.db, machine, who))

export const removeDesk = (s: Bench) => s.settle(s.machines.revoke(s.person.accountId, s.desk.machineId))

export const jobsOf = (s: Bench, action: WorkSpec['action']) => keptJobs(s.platform.db, s.person.accountId, action)

export const saidBy = ({ status, body }: Answer) => {
  const { error } = body as { error?: { code: string; message: string } }
  return { status, code: error?.code ?? null, message: error?.message ?? null }
}

export async function everythingOf({ platform, records, person }: Bench) {
  const tables = ['factory_attempts', 'factory_presses', 'factory_pulls', 'factory_compares', 'factory_test_jobs']
  const rows = await Promise.all(tables.map(async table => (await platform.db.query<{ row: string }>(`select to_jsonb(x)::text as row from ${table} x order by 1`)).rows))
  return { rows, runs: await keptRuns(platform.db), records: (await records.snapshot(person.accountId)).records }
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
