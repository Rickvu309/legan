import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import type { AccountId } from '../../../platform/index.ts'
import { testApp } from '../../../platform/testing/index.ts'
import { identity, testSignIn } from '../../identity/index.ts'
import { membersFor } from '../../identity/testing/members.ts'
import { workspace, type Mutation, type MutationResult } from '../index.ts'

type Data = Record<string, unknown>
type Sent = Partial<Pick<Mutation, 'mutationId' | 'baseRev' | 'from' | 'fromLong'>>
type Change = readonly [op: Mutation['op'], collection: string, id: string, data?: Data, more?: Sent]

export const ADMIN_ADDRESS = 'admin@studio.test'

export async function writers(t: TestContext, { together = true } = {}) {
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
  if (together) for (const [person, role] of [[admin, 'Admin'], [member, 'Member'], [colleague, 'Member'], [guest, 'Guest']] as const) await members.join(person, role)
  let n = 0
  const mutations = (changes: readonly Change[]) => changes.map(([op, collection, id, data, more]) => ({ mutationId: `m${n++}`, op, collection, id, ...(data && { data }), ...more }) as Mutation)
  const readerOf = (person: AccountId) => ({ workspace: owner, person })
  const send = (person: AccountId, ...changes: Change[]): Promise<MutationResult[]> => records.mutate(readerOf(person), 'browser', mutations(changes))
  const one = async (person: AccountId, ...change: Change): Promise<MutationResult> => (await send(person, change))[0] ?? assert.fail()
  const asServer = (...changes: Change[]) => records.mutate(owner, 'server:documents', mutations(changes).map(m => ({ ...m, mutationId: `documents:${m.mutationId}` })))
  const put = (collection: string, id: string, data: Data) => records.mutate(owner, 'browser', mutations([['put', collection, id, data]]))
  const stored = async (id: string, collection = 'documents') => {
    const { rows } = await db.query<{ data: Data | null; rev: number; deleted: boolean }>('select data, rev::int as rev, deleted from workspace_records where account_id = $1 and collection = $2 and id = $3', [owner, collection, id])
    return rows[0] ?? null
  }
  return { platform, db, people, records, members, owner, admin, member, colleague, guest, stranger, readerOf, mutations, send, one, asServer, put, stored }
}

export const entry = (person: string, role: 'Owner' | 'Can edit' | 'Can view') => ({ person, role })
