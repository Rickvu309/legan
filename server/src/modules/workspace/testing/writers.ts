import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import type { AccountId, Queryable, Tx } from '../../../platform/index.ts'
import { testApp } from '../../../platform/testing/index.ts'
import { identity, testSignIn } from '../../identity/index.ts'
import { membersFor } from '../../identity/testing/members.ts'
import { documentWritesIn } from '../documentWrites.ts'
import { workspace, type Mutation, type MutationResult } from '../index.ts'
import { readLastData } from '../read.ts'

type Data = Record<string, unknown>
type Sent = Partial<Pick<Mutation, 'mutationId' | 'baseRev' | 'from'>>
type Change = readonly [op: Mutation['op'], collection: string, id: string, data?: Data, more?: Sent]

export const ADMIN_ADDRESS = 'admin@studio.test'

export async function writers(t: TestContext) {
  const { app, platform } = await testApp([identity, workspace])
  t.after(() => platform.close())
  const { db } = platform
  const people = identity.start(platform, () => { throw new Error('Unexpected dependency') })
  const records = workspace.start(platform, <H extends object>() => people as unknown as H)
  records.policy('documents', { owner: 'documents', reads: 'document', titleField: 'title', strictFields: ['body', 'slides', 'design'], serverOwnedFields: ['sample'] })
  const signIn = async (address?: string) => (await testSignIn(app, platform, address)).accountId
  const { accountId: owner, headers } = await testSignIn(app, platform)
  assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const [admin, member, colleague, guest, stranger] = [await signIn(ADMIN_ADDRESS), await signIn(), await signIn(), await signIn(), await signIn()]
  const members = membersFor(db, owner)
  await members.allowSeveral()
  for (const [person, role] of [[admin, 'Admin'], [member, 'Member'], [colleague, 'Member'], [guest, 'Guest']] as const) await members.join(person, role)
  let n = 0
  const mutations = (changes: readonly Change[]) => changes.map(([op, collection, id, data, more]) => ({ mutationId: `m${n++}`, op, collection, id, ...(data && { data }), ...more }) as Mutation)
  const readerOf = (person: AccountId) => ({ workspace: owner, person })
  const put = (collection: string, id: string, data: Data) => records.mutate(owner, 'browser', mutations([['put', collection, id, data]]))
  const stored = async (id: string, q: Queryable = db) => {
    const { rows } = await q.query<{ data: Data | null; rev: number; deleted: boolean }>("select data, rev::int as rev, deleted from workspace_records where account_id = $1 and collection = 'documents' and id = $2", [owner, id])
    return rows[0] ?? null
  }
  const rulesIn = async (tx: Tx, person: AccountId) => {
    const everyone = await people.membersIn(tx, owner)
    const role = everyone.find(one => one.person === person)?.role ?? assert.fail()
    return documentWritesIn(tx, { reader: readerOf(person), role, members: new Set(everyone.map(one => one.person)), now: platform.clock.now().getTime() })
  }
  const one = (person: AccountId, ...change: Change): Promise<{ status: MutationResult['status']; reason?: string }> => db.tx(async tx => {
    const [m = assert.fail()] = mutations([change])
    const last = async () => (await readLastData(tx, owner, 'documents', [m.id])).get(m.id) ?? null
    const ruled = await (await rulesIn(tx, person)).rule(m, { row: await stored(m.id, tx), last, pending: [] })
    if ('refused' in ruled) return { status: 'refused', reason: ruled.refused }
    if ('conflict' in ruled) return { status: 'conflict' }
    return (await records.mutate(owner, 'browser', [ruled.m], { tx }))[0] ?? assert.fail()
  })
  return { platform, db, records, owner, admin, member, colleague, guest, stranger, readerOf, mutations, rulesIn, one, put, stored }
}

export const entry = (person: string, role: 'Owner' | 'Can edit' | 'Can view') => ({ person, role })
