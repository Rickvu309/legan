import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { writers } from './testing/writers.ts'

type Writers = Awaited<ReturnType<typeof writers>>
type Person = Writers['owner']

const team = (key: string, access: 'open' | 'invite', ...members: string[]) => ({ name: `Team ${members.length}`, key, access, lead: null, members })

const issue = (of: string, title: string) => ({ title, team: of, status: 'backlog' })

async function sharedPrefixes({ db, owner }: Writers) {
  const { rows } = await db.query<{ key: string; teams: string[] }>(
    `select upper(data ->> 'key') as key, array_agg(id order by id) as teams from workspace_records
     where account_id = $1 and collection = 'teams' and not deleted group by 1 having count(*) > 1 order by 1`,
    [owner],
  )
  return rows
}

async function setup(t: TestContext) {
  const s = await writers(t)
  await s.put('teams', 'open', team('OPS', 'open', s.owner))
  await s.put('teams', 'quiet', team('FIN', 'invite', s.owner))
  return s
}

for (const [name, key] of [['an open team has', 'OPS'], ['an open team has in other letters', 'ops'], ['a private team has', 'FIN'], ['a private team has in other letters', 'Fin']] as const) {
  test(`a new team does not get a prefix that ${name}`, async t => {
    const s = await setup(t)
    for (const [at, who] of [s.member, s.admin, s.owner].entries()) await s.one(who, 'put', 'teams', `new-${at}`, team(key, 'invite', who))
    assert.deepEqual(await sharedPrefixes(s), [])
  })

  test(`a team does not change to a prefix that ${name}`, async t => {
    const s = await setup(t)
    await s.put('teams', 'led', { ...team('LED', 'open', s.member), lead: s.member })
    await s.one(s.member, 'patch', 'teams', 'led', { key })
    assert.deepEqual(await sharedPrefixes(s), [])
  })
}

test('two people who ask for one free prefix at the same moment do not both get it', async t => {
  const s = await setup(t)
  const makes = (who: Person, id: string) => s.one(who, 'put', 'teams', id, team('NEW', 'invite', who))
  await Promise.all([makes(s.member, 'first'), makes(s.colleague, 'second')])
  assert.deepEqual(await sharedPrefixes(s), [])
})

test('a team keeps its own prefix when it is saved again, and the prefix of a deleted team without issues is free', async t => {
  const s = await setup(t)
  await s.put('teams', 'led', { ...team('LED', 'open', s.member), lead: s.member })
  assert.equal((await s.one(s.member, 'patch', 'teams', 'led', { key: 'LED', name: 'Next' })).status, 'applied')
  assert.equal((await s.one(s.owner, 'delete', 'teams', 'open')).status, 'applied')
  assert.equal((await s.one(s.member, 'put', 'teams', 'new', team('OPS', 'invite', s.member))).status, 'applied')
})

for (const letters of ['OPS', 'ops']) test(`the prefix of a deleted team stays taken while an issue has it: ${letters}`, async t => {
  const s = await setup(t)
  await s.put('issues', 'OPS-1', issue('open', 'Whitby'))
  assert.equal((await s.one(s.owner, 'delete', 'teams', 'open')).status, 'applied')
  assert.notEqual((await s.one(s.member, 'put', 'teams', 'new', team(letters, 'invite', s.member))).status, 'applied')
  assert.equal(await s.stored('new', 'teams'), null)
})

test('the refusal of a prefix that a private team has names nothing of that team', async t => {
  const s = await setup(t)
  await s.put('teams', 'quiet', { ...team('FIN', 'invite', s.colleague), name: 'Whitby' })
  await s.put('teams', 'led', { ...team('LED', 'open', s.member), lead: s.member })
  const answers = [await s.one(s.member, 'put', 'teams', 'new', team('FIN', 'invite', s.member)), await s.one(s.member, 'patch', 'teams', 'led', { key: 'FIN' })]
  assert.deepEqual(answers.map(({ status }) => status), ['refused', 'refused'])
  for (const answer of answers) if (answer.status === 'refused') assert.deepEqual([answer.reason, answer.message], ['identifier_taken', 'This identifier is taken. Choose another.'])
  for (const answer of answers) for (const word of ['quiet', 'Whitby', s.colleague]) assert.equal(JSON.stringify(answer).includes(word), false)
})

test('one person alone gives two teams one prefix as before', async t => {
  const s = await writers(t, { together: false })
  for (const id of ['one', 'two']) assert.equal((await s.one(s.owner, 'put', 'teams', id, team('OPS', 'open', s.owner))).status, 'applied')
  assert.equal((await sharedPrefixes(s)).length, 1)
})

test('two teams with one prefix draw from one row of numbers, and a page’s new issue never lands on another', async t => {
  const s = await setup(t)
  await s.put('teams', 'twin', team('FIN', 'open', s.owner))
  const makes = (id: string, of: string, title: string, more = {}) => s.one(s.owner, 'put', 'issues', id, issue(of, title), more)
  assert.equal((await makes('FIN-1', 'quiet', 'Whitby', { baseRev: 0 })).status, 'applied')
  assert.deepEqual((await s.records.snapshot(s.owner)).numbers, { FIN: 1 })
  assert.equal((await makes('FIN-1', 'twin', 'Yarrow', { baseRev: 0 })).status, 'conflict')
  assert.equal((await s.stored('FIN-1', 'issues'))?.data?.['title'], 'Whitby')
})

test('a new issue sent without the number it starts from lands on the one that has its id', async t => {
  const s = await setup(t)
  await s.put('issues', 'FIN-1', { title: 'Whitby', team: 'quiet' })
  assert.equal((await s.one(s.owner, 'put', 'issues', 'FIN-1', { title: 'Yarrow', team: 'open' })).status, 'applied')
  const { title, team: on } = (await s.stored('FIN-1', 'issues'))?.data ?? {}
  assert.deepEqual([title, on], ['Yarrow', 'open'])
})

test('only the original team can return to a prefix still on its issues', async t => {
  const s = await setup(t)
  await s.put('issues', 'Ops-12', issue('open', 'Plan'))
  assert.equal((await s.one(s.owner, 'patch', 'teams', 'open', { key: 'NEXT' })).status, 'applied')
  const other = await s.one(s.member, 'put', 'teams', 'new', team('ops', 'open', s.member))
  assert.deepEqual(other, { mutationId: other.mutationId, status: 'refused', reason: 'identifier_taken', message: 'This identifier is taken. Choose another.' })
  assert.equal((await s.one(s.owner, 'patch', 'teams', 'open', { key: 'OPS' })).status, 'applied')
})

test('two teams in one request take different identifiers', async t => {
  const s = await setup(t)
  const results = await s.send(s.member, ['put', 'teams', 'one', team('NEW', 'open', s.member)], ['put', 'teams', 'two', team('New', 'open', s.member)])
  assert.deepEqual(results.map(result => result.status === 'refused' ? result.reason : result.status), ['applied', 'identifier_taken'])
  assert.deepEqual(await sharedPrefixes(s), [])
})

test('only a complete issue prefix reserves an identifier', async t => {
  const s = await setup(t)
  await s.put('issues', 'AB-X-1', issue('quiet', 'Plan'))
  await s.put('issues', 'AB-other', issue('quiet', 'Plan'))
  assert.equal((await s.one(s.member, 'put', 'teams', 'new', team('AB', 'open', s.member))).status, 'applied')
})

test('a new team and a rename in one request see each other’s identifiers', async t => {
  const s = await setup(t)
  const results = await s.send(s.owner, ['put', 'teams', 'one', team('NEW', 'open', s.owner)], ['patch', 'teams', 'open', { key: 'new' }])
  assert.deepEqual(results.map(result => result.status === 'refused' ? result.reason : result.status), ['applied', 'identifier_taken'])
})

test('a conflicting rename keeps the old identifier and leaves the new one free', async t => {
  const s = await setup(t)
  const results = await s.send(s.owner,
    ['patch', 'teams', 'open', { key: 'NEXT' }, { baseRev: 42 }],
    ['put', 'teams', 'one', team('OPS', 'open', s.owner)],
    ['put', 'teams', 'two', team('NEXT', 'open', s.owner)])
  assert.deepEqual(results.map(result => result.status === 'refused' ? result.reason : result.status), ['conflict', 'identifier_taken', 'applied'])
  assert.equal((await s.stored('two', 'teams'))?.data?.['key'], 'NEXT')
})

test('the first team to ask after a deletion gets the released identifier', async t => {
  const s = await setup(t)
  const results = await s.send(s.owner,
    ['delete', 'teams', 'open'],
    ['put', 'teams', 'one', team('OPS', 'open', s.owner)],
    ['put', 'projects', 'p', { name: 'Plan', team: null, members: [s.owner], lead: null }],
    ['put', 'teams', 'two', team('ops', 'open', s.owner)])
  assert.deepEqual(results.map(result => result.status === 'refused' ? result.reason : result.status), ['applied', 'applied', 'applied', 'identifier_taken'])
})

test('a hundred new teams share one identifier lookup', async t => {
  const s = await setup(t)
  const changes = s.mutations(Array.from({ length: 100 }, (_, n) => ['put', 'teams', `new-${n}`, team(`T${n}`, 'open', s.member)]))
  let reads = 0
  const results = await s.db.tx(tx => s.records.mutate(s.readerOf(s.member), 'browser', changes, {
    tx: { ...tx, query: (sql, params) => {
      if (sql.includes('as identifier')) reads++
      return tx.query(sql, params)
    } },
  }))
  assert.equal(results.filter(result => result.status === 'applied').length, 100)
  assert.equal(reads, 1)
})

test('a prefix on issues of two teams stays reserved for both', async t => {
  const s = await setup(t)
  await s.put('issues', 'OLD-1', issue('open', 'Plan'))
  await s.put('issues', 'OLD-2', issue('quiet', 'Notes'))
  for (const id of ['open', 'quiet']) {
    const answer = await s.one(s.owner, 'patch', 'teams', id, { key: 'OLD' })
    assert.equal(answer.status === 'refused' && answer.reason, 'identifier_taken')
  }
})

test('a later group in one request sees the first team’s identifier', async t => {
  const s = await setup(t)
  const results = await s.send(s.owner,
    ['put', 'teams', 'one', team('NEW', 'open', s.owner)],
    ['put', 'projects', 'p', { name: 'Plan', team: null, members: [s.owner], lead: null }],
    ['put', 'teams', 'two', team('NEW', 'open', s.owner)])
  assert.deepEqual(results.map(result => result.status === 'refused' ? result.reason : result.status), ['applied', 'applied', 'identifier_taken'])
})

for (const [where, fields] of [['moved to another team', { team: 'quiet' }], ['has no team', {}]] as const) {
  test(`a team keeps its identifier when an issue ${where}`, async t => {
    const s = await setup(t)
    await s.put('issues', 'OPS-3', { title: 'Plan', ...fields })
    const saved = await s.one(s.owner, 'put', 'teams', 'open', { ...team('ops', 'open', s.owner), name: 'New name' })
    assert.equal(saved.status, 'applied')
    assert.equal((await s.stored('open', 'teams'))?.data?.['name'], 'New name')
    const other = await s.one(s.owner, 'put', 'teams', 'new', team('OPS', 'open', s.owner))
    assert.equal(other.status === 'refused' && other.reason, 'identifier_taken')
  })
}

test('two existing teams keep a shared identifier when saved', async t => {
  const s = await setup(t)
  await s.put('teams', 'twin', team('OPS', 'open', s.owner))
  for (const id of ['open', 'twin']) assert.equal((await s.one(s.owner, 'patch', 'teams', id, { key: 'OPS', name: 'New name' })).status, 'applied')
  const other = await s.one(s.owner, 'put', 'teams', 'new', team('OPS', 'open', s.owner))
  assert.equal(other.status === 'refused' && other.reason, 'identifier_taken')
})

test('a restored team needs a free identifier', async t => {
  const s = await setup(t)
  assert.equal((await s.one(s.owner, 'delete', 'teams', 'open')).status, 'applied')
  assert.equal((await s.one(s.owner, 'put', 'teams', 'new', team('OPS', 'open', s.owner))).status, 'applied')
  const restored = await s.one(s.owner, 'put', 'teams', 'open', team('OPS', 'open', s.owner))
  assert.equal(restored.status === 'refused' && restored.reason, 'identifier_taken')
})

test('a new identifier must be text when people share a workspace', async t => {
  const s = await setup(t)
  await s.put('teams', 'digits', team('42', 'open', s.owner))
  const answers = await s.send(s.owner, ['put', 'teams', 'new', { ...team('', 'open', s.owner), key: 42 }], ['patch', 'teams', 'open', { key: 42 }])
  assert.deepEqual(answers.map(answer => answer.status === 'refused' && answer.reason), ['forbidden', 'forbidden'])
  assert.equal((await s.one(s.owner, 'patch', 'teams', 'open', { key: '' })).status, 'applied')
  assert.equal((await s.one(s.owner, 'patch', 'teams', 'open', { name: 'Renamed' })).status, 'applied')
})

test('a team can keep its stored numeric identifier when its name changes', async t => {
  const s = await setup(t)
  const fields = { ...team('', 'open', s.owner), key: 42 }
  await s.put('teams', 'digits', fields)
  assert.equal((await s.one(s.owner, 'put', 'teams', 'digits', { ...fields, name: 'New name' })).status, 'applied')
  assert.equal((await s.stored('digits', 'teams'))?.data?.['key'], 42)
})

test('one person alone can still send a numeric identifier', async t => {
  const s = await writers(t, { together: false })
  assert.equal((await s.one(s.owner, 'put', 'teams', 'digits', { ...team('', 'open', s.owner), key: 42 })).status, 'applied')
})

for (const op of ['patch', 'put'] as const) {
  test(`a ${op} that renames a team frees its identifier for the next team`, async t => {
    const s = await setup(t)
    const results = await s.send(s.owner, [op, 'teams', 'open', team('NEXT', 'open', s.owner)], ['put', 'teams', 'new', team('ops', 'open', s.owner)])
    assert.deepEqual(results.map(result => result.status), ['applied', 'applied'])
  })
}

test('an issue keeps the identifier after a rename in the same batch', async t => {
  const s = await setup(t)
  await s.put('issues', 'OPS-3', issue('open', 'Plan'))
  const results = await s.send(s.owner, ['patch', 'teams', 'open', { key: 'NEXT' }], ['put', 'teams', 'new', team('ops', 'open', s.owner)])
  assert.deepEqual(results.map(result => result.status === 'refused' ? result.reason : result.status), ['applied', 'identifier_taken'])
})

test('a chain of renames takes each identifier in order', async t => {
  const s = await setup(t)
  const results = await s.send(s.owner,
    ['patch', 'teams', 'open', { key: 'NEXT' }],
    ['patch', 'teams', 'quiet', { key: 'ops' }],
    ['put', 'teams', 'last', team('FIN', 'open', s.owner)])
  assert.deepEqual(results.map(result => result.status), ['applied', 'applied', 'applied'])
})

test('one person alone may share and reuse identifiers in one batch', async t => {
  const s = await writers(t, { together: false })
  const results = await s.send(s.owner,
    ['put', 'teams', 'one', team('OPS', 'open', s.owner)],
    ['put', 'teams', 'two', team('OPS', 'open', s.owner)],
    ['put', 'teams', 'three', team('OLD', 'open', s.owner)],
    ['patch', 'teams', 'three', { key: 'NEXT' }],
    ['put', 'teams', 'four', team('OLD', 'open', s.owner)])
  assert.deepEqual(results.map(result => result.status), Array(5).fill('applied'))
  assert.equal((await s.stored('three', 'teams'))?.data?.['key'], 'NEXT')
})

test('a team sees issue prefixes written after the previous team in its batch', async t => {
  const s = await setup(t)
  const results = await s.send(s.owner,
    ['put', 'teams', 'first', team('FIRST', 'open', s.owner)],
    ['put', 'issues', 'FRESH-3', issue('first', 'Plan')],
    ['put', 'teams', 'last', team('fresh', 'open', s.owner)])
  assert.deepEqual(results.map(result => result.status === 'refused' ? result.reason : result.status), ['applied', 'applied', 'identifier_taken'])
})

test('a chain of one hundred renames reads issue prefixes once', async t => {
  const s = await setup(t)
  const creates = s.mutations(Array.from({ length: 100 }, (_, n) => ['put', 'teams', `row-${n}`, team(`T${n}`, 'open', s.owner)]))
  await s.records.mutate(s.readerOf(s.owner), 'browser', creates)
  const renames = s.mutations(Array.from({ length: 100 }, (_, n) => ['patch', 'teams', `row-${n}`, { key: n ? `T${n - 1}` : 'FIRST' }]))
  let reads = 0
  const results = await s.db.tx(tx => s.records.mutate(s.readerOf(s.owner), 'browser', renames, {
    tx: { ...tx, query: (sql, params) => {
      if (sql.includes('substring(id') && params?.includes('issues')) reads++
      return tx.query(sql, params)
    } },
  }))
  assert.equal(results.filter(result => result.status === 'applied').length, 100)
  assert.equal(reads, 1)
})

test('a new team can have a null identifier', async t => {
  const s = await setup(t)
  const answer = await s.one(s.member, 'put', 'teams', 'new', { ...team('', 'open', s.member), key: null })
  assert.equal(answer.status, 'applied')
  assert.equal((await s.stored('new', 'teams'))?.data?.['key'], null)
})

test('a team can clear its identifier with a null patch', async t => {
  const s = await setup(t)
  const results = await s.send(s.owner, ['patch', 'teams', 'open', { key: null }], ['put', 'teams', 'new', team('OPS', 'open', s.owner)])
  assert.deepEqual(results.map(result => result.status), ['applied', 'applied'])
  assert.equal((await s.stored('open', 'teams'))?.data?.['key'], null)
})
