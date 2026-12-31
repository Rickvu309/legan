import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import type { AccountId, FileId } from '../../../platform/index.ts'
import { testApp } from '../../../platform/testing/index.ts'
import { identity, testSignIn } from '../../identity/index.ts'
import { membersFor } from '../../identity/testing/members.ts'
import { workspace, type Mutation, type Outcome } from '../../workspace/index.ts'
import { files, type PutInput } from '../index.ts'
import { startWith } from './start.ts'

type Data = Record<string, unknown>
export type Change = [op: Mutation['op'], collection: string, id: string, data?: Data, more?: Partial<Pick<Mutation, 'mutationId' | 'baseRev' | 'from'>>]

const told = (outcome: Outcome) => (outcome.status === 'refused' ? outcome.reason : outcome.status)

export async function studio(t: TestContext) {
  const { app, platform } = await testApp([identity, workspace, files])
  t.after(() => platform.close())
  const { db } = platform
  const { people, records, handle: stored } = startWith(platform)
  records.policy('documents', { owner: 'documents', reads: 'document' })
  const { accountId: owner, headers } = await testSignIn(app, platform)
  assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const [member, colleague, stranger] = [(await testSignIn(app, platform)).accountId, (await testSignIn(app, platform)).accountId, (await testSignIn(app, platform)).accountId]
  const members = membersFor(db, owner)
  const together = async () => {
    await members.allowSeveral()
    for (const person of [member, colleague]) await members.join(person, 'Member')
  }
  let n = 0
  const mutations = (changes: readonly Change[]) => changes.map(([op, collection, id, data, more]) => ({ mutationId: `m${n++}`, op, collection, id, ...(data && { data }), ...more }) as Mutation)
  const write = async (...changes: Change[]) => {
    const results = await records.mutate(owner, 'browser', mutations(changes))
    assert.deepEqual(results.map(({ status }) => status), changes.map(() => 'applied'))
  }
  const writes = async (person: AccountId, ...changes: Change[]) =>
    (await records.mutate({ workspace: owner, person }, 'browser', mutations(changes))).map(result => (result.status === 'duplicate' ? `again ${told(result.first)}` : told(result)))
  const names = new Map([[owner, 'owner'], [member, 'member'], [colleague, 'colleague'], [stranger, 'stranger']])
  const store = async (name: string, more: Partial<PutInput> = {}) => (await stored.put(owner, { name: `${name}.txt`, body: Buffer.from(name), source: 'upload', uploader: member, ...more })).id
  const old = async (name: string) => {
    const id = await store(name)
    await db.query('update files_files set uploader = null, ever_held = null where id = $1', [id])
    return id
  }
  const readers = async (file: FileId) => {
    const read: string[] = []
    for (const [person, name] of names) if ((await db.tx(tx => stored.openIn(tx, { workspace: owner, person }, [file]))).has(file)) read.push(name)
    return read
  }
  await write(
    ['put', 'teams', 'open', { access: 'open', members: ['mv'] }],
    ['put', 'teams', 'quiet', { access: 'invite', members: [member] }],
    ['put', 'projects', 'closed', { name: 'Closed', team: 'quiet', members: [member] }],
  )
  return { platform, db, handles: [people, records, stored], stored, records, owner, member, colleague, stranger, together, write, writes, store, old, readers }
}

export const link = (fileId: string) => ({ fileId, name: 'plan.txt', size: 4 })
export const picture = (file: string) => ({ body: [{ id: 'b1', type: 'picture', file }] })
