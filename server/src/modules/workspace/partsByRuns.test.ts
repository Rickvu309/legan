import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { migrate, newId, type AccountId, type Tx } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace, type Mutation, type MutationResult, type Reader } from './index.ts'
import { LIMITS } from './limits.ts'
import { applyInParts } from './parts.ts'

type Data = Record<string, unknown>
type Role = 'Owner' | 'Admin' | 'Member'

const platform = await testPlatform()
after(() => platform.close())
const { db } = platform
await migrate(db, [identity, workspace])
const signedIn = identity.start(platform, () => { throw new Error('Unexpected dependency') })
const roles = new Map<string, Role>()
const isSole = (account: AccountId, person: string) => roles.get(`${account} ${person}`) === 'Owner' && ![...roles.keys()].some(key => key.startsWith(`${account} `) && key !== `${account} ${person}`)
const service = {
  ...signedIn,
  async membershipIn(_tx: Tx, { workspace: account, person }: Reader) {
    const role = roles.get(`${account} ${person}`)
    return role ? { role, sole: isSole(account, person) } : null
  },
  async membersIn(_tx: Tx, account: AccountId) {
    return [...roles].flatMap(([key, role]) => {
      const person = key.split(' ')[1] as AccountId
      return key.startsWith(`${account} `) ? [{ person, role, sole: isSole(account, person) }] : []
    })
  },
}
const ws = workspace.start(platform, <H extends object>() => service as unknown as H)

let sent = 0
const change = (op: Mutation['op'], collection: string, id: string, data?: Data, more: Partial<Mutation> = {}) => ({ mutationId: `m-${++sent}`, op, collection, id, ...(data && { data }), ...more }) as Mutation

function chooser(seed: number) {
  let state = seed
  const next = () => (state = (state * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648
  return { next, one: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]! }
}

function people() {
  const account = newId('acct')
  const [admin, member] = [`${account}-admin` as AccountId, `${account}-member` as AccountId]
  for (const [person, role] of [[account, 'Owner'], [admin, 'Admin'], [member, 'Member']] as const) roles.set(`${account} ${person}`, role)
  const by = (person: AccountId): Reader => ({ workspace: account, person })
  return { account, owner: by(account), admin: by(admin), member: by(member) }
}

const plain = (value: unknown, account: string) => JSON.parse(JSON.stringify(value).replaceAll(account, 'ACCOUNT').replaceAll(/"seq":\d+/g, '"seq":0').replaceAll(/\bta_\w+/g, 'LINE').replaceAll(/workspace:feed:\w+/g, 'FEED')) as unknown

async function rowsOf(account: AccountId) {
  const [records, changes, mutations] = await Promise.all([
    db.query('select collection, id, data, rev, deleted, person from workspace_records where account_id = $1 order by collection, id', [account]),
    db.query('select collection, id, op, data, rev, origin, person from workspace_changes where account_id = $1 order by seq', [account]),
    db.query('select m.collection, m.id, m.status, m.reason, c.rev from workspace_mutations m left join workspace_changes c on c.seq = m.seq where m.account_id = $1 order by m.collection, m.id, m.status, m.reason, c.rev', [account]),
  ])
  return plain([records.rows, changes.rows, mutations.rows], account)
}

function randomBatch(seed: number, account: AccountId, person: AccountId) {
  const { next, one } = chooser(seed)
  const all = [account, `${account}-admin`, `${account}-member`]
  const ids = ['a', 'b', 'c', 'd', 'e', 'f']
  const members = () => all.filter(() => next() < 0.5)
  const made: Mutation[] = []
  while (made.length < 90) {
    const collection = one(['teams', 'teams', 'projects', 'projects', 'savedViews', 'documents'])
    const id = `${collection}-${one(ids)}`
    const team = () => one([null, ...ids.map(name => `teams-${name}`)])
    const contents: Record<string, () => Data> = {
      teams: () => ({ name: one(['One', 'Two']), members: next() < 0.8 ? [...new Set([...members(), person])] : members(), lead: one([null, person]), access: one(['open', 'invite']) }),
      projects: () => ({ name: one(['One', 'Two']), team: team(), members: [person], lead: null }),
      savedViews: () => ({ name: one(['One', 'Two']), owner: person, shared: one(['Only me', 'Workspace', ...ids.map(name => `teams-${name}`)]) }),
      documents: () => ({ title: one(['One', 'Two']), owner: person, visibility: one(['Restricted', 'Studio']), ...(next() < 0.5 && { team: team() }), ...(next() < 0.3 && { project: `projects-${one(ids)}` }) }),
    }
    const data = contents[collection]!()
    const op = one(['put', 'put', 'patch', 'patch', 'delete'] as const)
    const part = Object.fromEntries(Object.entries(data).filter(() => next() < 0.5))
    const more = next() < 0.15 ? { baseRev: one([0, 1, 2]) } : next() < 0.15 ? { from: { name: 'One' } } : {}
    const m = change(op, collection, id, op === 'delete' ? undefined : op === 'put' ? data : part, more)
    made.push(m)
    if (next() < 0.08) made.push(one(made))
  }
  return made
}

const outcome = (result: MutationResult) => (result.status === 'duplicate' ? result.first : result)
const done = (result: MutationResult) => [result.status, outcome(result).status]
const isUnread = (result: MutationResult) => {
  const told = outcome(result)
  return told.status === 'refused' && told.reason === 'not_found'
}
const inTurn = (count: number, person: AccountId, name = 'new') => Array.from({ length: count }, (_, n) => (n % 2 ? change('put', 'projects', `${name}-${n}`, { name: 'P', team: null, members: [person], lead: null }) : change('put', 'teams', `${name}-${n}`, { name: 'T', access: 'open', members: [person], lead: null })))

async function partsOf(writer: AccountId | Reader, batch: readonly Mutation[]) {
  const sizes: number[] = []
  await applyInParts(db, new Map(), writer, batch, async part => (sizes.push(part.length), []))
  return sizes
}

test('a batch cut by its runs stores what the whole one stores, and answers alike but for what its writer may not read', { timeout: 100_000 }, async () => {
  const seen = { applied: 0, refused: 0, conflict: 0, duplicate: 0 }
  const across = { parts: 0, repeated: 0, records: 0 }
  for (let round = 0; round < 40; round++) {
    const answers: MutationResult[][] = []
    const stored: unknown[] = []
    for (const way of ['whole', 'cut'] as const) {
      const { account, admin, member } = people()
      const reader = round % 3 ? member : admin
      const before = sent
      const batch = randomBatch(round + 1, account, reader.person)
      sent = before
      const earlier = new Set<string>()
      const write = async (part: readonly Mutation[]) => {
        const results = await ws.mutate(reader, 'browser', part)
        for (const { record } of results.map(outcome) as { record?: { collection: string; id: string; data: Data | null } }[]) {
          if (!record?.data || !(await ws.get(account, record.collection, record.id))) continue
          across.records++
          assert.ok(await ws.get(reader, record.collection, record.id), `${round} ${record.collection} ${record.id}`)
        }
        across.parts++
        across.repeated += part.filter(m => earlier.has(m.mutationId)).length
        for (const m of part) earlier.add(m.mutationId)
        return results
      }
      const results = way === 'whole' ? await write(batch) : (await applyInParts(db, new Map(), reader, batch, write))!
      for (const { status } of results) seen[status]++
      answers.push(results)
      stored.push(await rowsOf(account))
    }
    const [whole, cut] = answers as [MutationResult[], MutationResult[]]
    assert.equal(cut.length, whole.length)
    for (const [at, one] of whole.entries()) if (!isUnread(one) && !isUnread(cut[at]!)) assert.deepEqual(done(cut[at]!), done(one), `round ${round} change ${at}`)
    assert.deepEqual(stored[1], stored[0], `round ${round}`)
  }
  assert.ok(Object.values(seen).every(count => count > 50), JSON.stringify(seen))
  assert.ok(across.parts > 120 && across.repeated > 10 && across.records > 500, JSON.stringify(across))
})

test('only the parts of a person beside others end after a number of runs', async () => {
  const { account, owner, admin } = people()
  const long = inTurn(45, admin.person)
  assert.deepEqual(await partsOf(admin, long), [10, 10, 10, 10, 5])
  assert.deepEqual(await partsOf(owner, long), [45])
  assert.deepEqual(await partsOf(account, long), [45])
  assert.deepEqual(await partsOf(admin, long.slice(0, 25)), [25])
  const usual = { ...LIMITS }
  try {
    Object.assign(LIMITS, { partBytes: 50_000, recordBytes: 20_000 })
    const large = long.map(m => ({ ...m, data: { ...m.data, text: 'x'.repeat(9_000) } }))
    const [bySize, byBoth] = [await partsOf(owner, large), await partsOf(admin, large)]
    assert.ok(bySize.length > 5 && bySize.every(size => size < 10), String(bySize))
    assert.deepEqual(byBoth, bySize)
  } finally {
    Object.assign(LIMITS, usual)
  }
  assert.deepEqual(await partsOf(admin, Array.from({ length: 100 }, (_, n) => change('put', 'teams', `t-${n}`, { name: 'T' }))), [100])
})

test('after a break in the middle the same batch saves the rest and stores what the whole one stores', async () => {
  const stored: unknown[] = []
  let repeated: unknown[] = []
  for (const breaks of [false, true]) {
    const { account, admin } = people()
    const before = sent
    const batch = inTurn(45, admin.person)
    sent = before
    if (breaks) {
      let parts = 0
      await assert.rejects(applyInParts(db, new Map(), admin, batch, async part => {
        if (parts++ === 2) throw new Error('Broken off')
        return ws.mutate(admin, 'browser', part)
      }), /Broken off/)
      const results = (await ws.mutateInParts(admin, batch))!
      assert.deepEqual(plain(results.slice(0, 20), account), repeated.slice(0, 20))
      assert.deepEqual(results.slice(20).map(one => one.status), batch.slice(20).map(() => 'applied'))
      assert.deepEqual(results.map(one => one.mutationId), batch.map(one => one.mutationId))
    } else {
      await ws.mutate(admin, 'browser', batch)
      repeated = plain(await ws.mutate(admin, 'browser', batch), account) as unknown[]
      assert.ok(repeated.every(one => (one as MutationResult).status !== 'applied'))
    }
    stored.push(await rowsOf(account))
  }
  assert.deepEqual(stored[1], stored[0])
})

test('a request id stays with its record across two parts', async () => {
  const { account, admin } = people()
  const batch = inTurn(45, admin.person)
  const first = batch[1]
  const results = (await ws.mutateInParts(admin, [...batch, first!, { ...first!, id: 'another' }]))!
  assert.deepEqual(results.slice(0, 45).map(one => one.status), batch.map(() => 'applied'))
  const [again, other] = results.slice(45)
  assert.deepEqual([again!.status, outcome(again!).status, again!.mutationId], ['duplicate', 'applied', first!.mutationId])
  assert.deepEqual([other!.status, 'reason' in other! && other.reason], ['refused', 'invalid_mutation'])
  assert.equal(await ws.get(account, 'teams', 'another'), null)
})

test('each part answers with what its writer may read when it ends', async () => {
  for (const between of [0, 30]) for (const leaves of ['first', 'last'] as const) {
    const { admin, member } = people()
    await ws.mutate(member, 'browser', [
      change('put', 'teams', 'quiet', { name: 'Quiet', access: 'invite', members: [admin.person, member.person], lead: null }),
      change('put', 'documents', 'd', { owner: member.person, visibility: 'Quiet', team: 'quiet', title: 'Whitby' }),
    ])
    const words = change('patch', 'documents', 'd', { title: 'Yarrow' })
    const leave = change('patch', 'teams', 'quiet', { members: [member.person] })
    const batch = [leaves === 'first' ? leave : words, ...inTurn(between, admin.person), leaves === 'first' ? words : leave]
    const results = (await ws.mutateInParts(admin, batch))!
    const answer = results[batch.indexOf(words)]!
    const left = results[batch.indexOf(leave)]!
    assert.equal(left.status, 'applied')
    assert.doesNotMatch(JSON.stringify(left), /Quiet/)
    assert.equal(answer.status, leaves === 'first' ? 'refused' : 'applied')
    assert.equal(JSON.stringify(answer).includes('Yarrow'), leaves === 'last' && between === 30)
    assert.doesNotMatch(JSON.stringify(answer), /Whitby/)
    assert.equal(await ws.get(admin, 'documents', 'd'), null)
    assert.equal((await ws.get(member, 'documents', 'd'))?.data?.['title'], leaves === 'first' ? 'Whitby' : 'Yarrow')
  }
})

test('a right that somebody else takes away between two parts ends with the part before', async () => {
  for (const loses of ['document', 'workspace'] as const) {
    const { account, admin, member } = people()
    await ws.mutate(member, 'browser', [
      change('put', 'teams', 'quiet', { name: 'Quiet', access: 'invite', members: [admin.person, member.person], lead: null }),
      change('put', 'documents', 'd', { owner: member.person, visibility: 'Quiet', team: 'quiet', title: 'Whitby' }),
    ])
    const batch = Array.from({ length: 40 }, (_, n) => (n % 2 ? change('put', 'projects', `p-${n}`, { name: 'P', team: null, members: [admin.person], lead: null }) : change('patch', 'documents', 'd', { title: `Title ${n}` })))
    const parts: number[] = []
    const results = (await applyInParts(db, new Map(), admin, batch, async part => {
      const written = await ws.mutate(admin, 'browser', part)
      if (!parts.length && loses === 'document') assert.equal((await ws.mutate(member, 'browser', [change('patch', 'teams', 'quiet', { members: [member.person] })]))[0]!.status, 'applied')
      if (!parts.length && loses === 'workspace') roles.delete(`${account} ${admin.person}`)
      parts.push(part.length)
      return written
    }))!
    assert.deepEqual(parts, [10, 10, 10, 10])
    const isLost = (n: number) => n >= 10 && (loses === 'workspace' || n % 2 === 0)
    assert.deepEqual(results.map(one => ('reason' in one ? one.reason : one.status)), batch.map((_, n) => (isLost(n) ? 'not_found' : 'applied')))
    assert.ok(results.every((one, n) => !isLost(n) || !('record' in one)))
    assert.equal((await ws.get(account, 'documents', 'd'))?.data?.['title'], 'Title 8')
    const { rows } = await db.query<{ lines: number }>("select count(*)::int lines from workspace_changes where account_id = $1 and collection = 'documents'", [account])
    assert.equal(rows[0]?.lines, 6)
    const projects = await ws.everyId(account, 'projects')
    assert.deepEqual(new Set(projects), new Set(batch.flatMap((m, n) => (m.collection === 'projects' && !isLost(n) ? [m.id] : []))))
  }
})
