import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MutationResult } from './modules/workspace/index.ts'
import type { Person } from './testing/addresses.ts'
import { names, workItems, type Data } from './testing/workItems.ts'

const s = await workItems()
const { records, workspace, owner, admin, member, colleague, guest, stranger, everyone, insiders, change, store, stored, told, whoDoes, item, next, holds, reads } = s
const team = [member, colleague]
const reviewers = (person: Person) => [{ person: person.accountId, role: 'Reviewer' }]

const PLACES: readonly (readonly [name: string, place: Data, readers: readonly Person[]])[] = [
  ['an open team', { team: 'studio' }, insiders],
  ['no team', { team: null }, insiders],
  ['a private team', { team: 'quiet' }, team],
  ['a project of a guest', { team: 'studio', project: 'launch' }, everyone],
  ['a project of a private team', { team: 'studio', project: 'hush' }, team],
  ['a private team and a project of a guest', { team: 'quiet', project: 'launch' }, team],
  ['an import that is private', { team: 'studio', importedPrivate: true }, [owner]],
]
const NOWHERE: readonly Data[] = [{ team: 'nowhere' }, { team: 'studio', project: 'nowhere' }]

const AT = '2026-12-16T10:00:00.000Z'
const comment = (who: Person, issue: string, more: Data = {}): Data => ({ issue, kind: 'comment', who: who.accountId, text: 'Ready', at: AT, replies: [], attach: [], ...more })

const said = (answers: readonly MutationResult[]) => ['Zennor', 'Yarrow'].filter(word => JSON.stringify(answers).includes(word))

const web = (id: string) => ({ path: `/issues/${id}/web`, body: { requestId: next('web'), allowed: true } })

test('the places of these tests are read by the people that each of them names', async () => {
  for (const [name, place, readers] of PLACES) {
    const id = await holds(place)
    const found: string[] = []
    for (const who of everyone) if (await reads(who, id)) found.push(who.name)
    assert.deepEqual([name, found], [name, names(readers)])
  }
})

test('W3g the server writes a work item in every place', async () => {
  for (const [name, place] of PLACES) {
    const id = await holds(place)
    const answers = [
      await records.setIssueDocument(workspace, 'server:documents', { mutationId: `documents:${next('write')}`, id, document: 'made' }),
      await records.addActivity(workspace, 'server:documents', { mutationId: `documents:${next('write')}`, id: next('line'), entry: { issue: id, kind: 'comment', who: 'legan', text: 'Done', at: AT, attach: [] } }),
    ]
    assert.deepEqual([name, answers.map(({ status }) => status)], [name, ['applied', 'applied']])
  }
})

for (const way of s.ways) {
  const { name: by, send } = way

  test(`W3a a work item is changed, commented on, deleted and brought back by who may read it, ${by}`, async () => {
    const found: Record<string, string[]> = {}
    const wanted: Record<string, string[]> = {}
    const writes: Readonly<Record<string, (who: Person, place: Data) => Promise<ReturnType<typeof change>>>> = {
      changes: async (_who, place) => change('patch', 'issues', await holds(place), { title: 'Changed' }),
      'writes whole': async (_who, place) => change('put', 'issues', await holds(place), item({ ...place, title: 'Changed' })),
      'comments on': async (who, place) => change('put', 'activity', next('comment'), comment(who, await holds(place))),
      deletes: async (_who, place) => change('delete', 'issues', await holds(place)),
      'brings back': async (_who, place) => change('put', 'issues', await store('issues', await holds(place), null), item(place)),
    }
    for (const [name, place, readers] of PLACES) for (const [does, make] of Object.entries(writes)) {
      found[`${does} one in ${name}`] = await whoDoes(way, everyone, who => make(who, place))
      wanted[`${does} one in ${name}`] = names(readers)
    }
    assert.deepEqual(found, wanted)
  })

  test(`W3a a closed work item is not taken out of its place by writing it whole or bringing it back elsewhere, ${by}`, async () => {
    const live = await whoDoes(way, everyone, async () => change('put', 'issues', await holds({ team: 'quiet' }), item({ team: 'studio' })))
    const back = await whoDoes(way, everyone, async () => change('put', 'issues', await store('issues', await holds({ team: 'quiet' }), null), item({ team: 'studio' })))
    assert.deepEqual({ live, back }, { live: names(team), back: names(team) })
  })

  test(`W3b a work item is made only in a team and a project that its writer may read, ${by}`, async () => {
    const found: Record<string, string[]> = {}
    const wanted: Record<string, string[]> = {}
    for (const [name, place, readers] of PLACES) {
      found[name] = await whoDoes(way, everyone, async () => change('put', 'issues', next('new'), item(place)))
      wanted[name] = names(readers)
    }
    for (const place of NOWHERE) {
      const name = JSON.stringify(place)
      found[name] = await whoDoes(way, everyone, async () => change('put', 'issues', next('new'), item(place)))
      wanted[name] = []
    }
    const made = next('made')
    const batch = await told(way, member, change('put', 'teams', made, { name: 'Made', access: 'invite', members: [member.accountId], lead: null }), change('put', 'issues', next('new'), item({ team: made })))
    assert.deepEqual({ ...found, batch }, { ...wanted, batch: ['done', 'done'] })
  })

  test(`W3c a work item is moved by who may read both places, ${by}`, async () => {
    const moves: readonly (readonly [name: string, from: Data, to: Data, may: readonly Person[]])[] = [
      ['into a private team', { team: 'studio' }, { team: 'quiet' }, team],
      ['out of a private team', { team: 'quiet' }, { team: 'studio' }, team],
      ['into a project of a private team', { team: 'studio' }, { project: 'hush' }, team],
      ['out of the project of a guest', { team: 'studio', project: 'launch' }, { project: null }, insiders],
      ['to another project of the guest', { team: 'studio', project: 'launch' }, { project: 'porch' }, everyone],
      ['into a private import', { team: 'studio' }, { importedPrivate: true }, [owner]],
      ['out of a private import', { team: 'studio', importedPrivate: true }, { importedPrivate: false }, [owner]],
      ['into a team that is not there', { team: 'studio' }, { team: 'nowhere' }, []],
      ['into a project that is not there', { team: 'studio' }, { project: 'nowhere' }, []],
    ]
    const found: Record<string, string[]> = {}
    const wanted: Record<string, string[]> = {}
    for (const [name, from, to, may] of moves) {
      found[`${name}, a field`] = await whoDoes(way, everyone, async () => change('patch', 'issues', await holds(from), to))
      found[`${name}, whole`] = await whoDoes(way, everyone, async () => change('put', 'issues', await holds(from), item({ ...from, ...to })))
      wanted[`${name}, a field`] = wanted[`${name}, whole`] = names(may)
    }
    const left = 'the project left out of the whole item'
    const { project: _project, ...bare } = item({ team: 'studio' })
    found[left] = await whoDoes(way, everyone, async () => change('put', 'issues', await holds({ team: 'studio', project: 'launch' }), bare))
    wanted[left] = names(insiders)
    assert.deepEqual(found, wanted)
  })

  test(`W3c a work item goes only under an item, and beside a document, that its writer may read, ${by}`, async () => {
    const open = await holds({ team: 'studio' })
    const closed = await holds({ team: 'quiet' })
    const [plan, own] = [next('plan'), next('own')]
    await store('documents', plan, { owner: member.accountId, title: 'Plan', visibility: 'Workspace', body: [] })
    await store('documents', own, { owner: member.accountId, title: 'Own', visibility: 'Restricted', body: [] })
    const fields: readonly (readonly [name: string, data: Data, may: readonly Person[]])[] = [
      ['an open parent', { parent: open }, insiders],
      ['a closed parent', { parent: closed }, team],
      ['a parent that is not there', { parent: 'nowhere' }, []],
      ['an open document', { document: plan }, insiders],
      ['a closed document', { document: own }, [member]],
      ['a document that is not there', { document: 'nowhere' }, []],
    ]
    const found: Record<string, string[]> = {}
    const wanted: Record<string, string[]> = {}
    for (const [name, data, may] of fields) {
      found[`${name}, set`] = await whoDoes(way, insiders, async () => change('patch', 'issues', await holds({ team: 'studio' }), data))
      found[`${name}, new`] = await whoDoes(way, insiders, async () => change('put', 'issues', next('new'), item({ team: 'studio', ...data })))
      wanted[`${name}, set`] = wanted[`${name}, new`] = names(may)
    }
    const kept = await holds({ team: 'studio', parent: closed, document: own })
    const words = await told(way, admin, change('patch', 'issues', kept, { title: 'Changed' }))
    const { parent, document } = (await stored('issues', kept))?.data ?? {}
    assert.deepEqual({ ...found, words, parent, document }, { ...wanted, words: ['done'], parent: closed, document: own })
  })

  test(`W3d the owner outside a private team writes nothing there until they add themselves, and the team is told, ${by}`, async () => {
    const hall = await store('teams', next('hall'), { name: 'Hall', access: 'invite', members: [member.accountId], lead: null })
    const id = await holds({ team: hall })
    const writes = () => [change('patch', 'issues', id, { title: 'Changed' }), change('put', 'activity', next('comment'), comment(owner, id)), change('put', 'issues', next('new'), item({ team: hall }))]
    const before = await told(way, owner, ...writes())
    const joins = await told(way, owner, change('patch', 'teams', hall, { members: [member.accountId, workspace] }))
    const after = await told(way, owner, ...writes().map(m => (m.id === id ? { ...m, data: { title: 'Changed again' } } : m)))
    const lines = (await stored('teamActivity', hall))?.data['value']
    const heard = Array.isArray(lines) ? lines.map(({ who, text }: Data) => [who, text]) : []
    assert.deepEqual({ before, joins, after, lines: heard }, {
      before: ['not_found', 'not_found', 'not_found'], joins: ['done'], after: ['done', 'done', 'done'], lines: [['mv', 'joined the team']],
    })
  })

  test(`W3e a work item is given only to somebody who can read it where it ends up, ${by}`, async () => {
    const people = [...everyone, stranger]
    const found: Record<string, string[]> = {}
    const wanted: Record<string, string[]> = {}
    const given = async (place: Data, to: Data): Promise<string[]> => {
      const got: string[] = []
      for (const who of people) {
        const [answer] = await told(way, member, change('patch', 'issues', await holds(place), { ...to, assignee: who.accountId }))
        if (answer === 'done') got.push(who.name)
        else if (answer === 'not_found' || answer?.includes('stored')) got.push(`${who.name}: ${answer}`)
      }
      return got
    }
    for (const [name, place, readers] of PLACES.filter(([, , may]) => may.includes(member))) {
      found[name] = await given(place, {})
      found[`${name}, with a move`] = await given({ team: 'studio' }, place)
      wanted[name] = wanted[`${name}, with a move`] = names(readers)
      found[`${name}, new`] = []
      for (const who of people) {
        const [answer] = await told(way, member, change('put', 'issues', next('new'), item({ ...place, assignee: who.accountId })))
        if (answer === 'done') found[`${name}, new`]?.push(who.name)
      }
      wanted[`${name}, new`] = names(readers)
    }
    const nobody = await told(way, member, change('patch', 'issues', await holds({ team: 'studio' }), { assignee: 'nobody-here' }))
    const taken = await told(way, member, change('patch', 'issues', await holds({ team: 'quiet', assignee: colleague.accountId }), { assignee: null }))
    const moved = await holds({ team: 'studio' })
    const batch = await told(way, member, change('patch', 'issues', moved, { team: 'quiet' }), change('patch', 'issues', moved, { assignee: admin.accountId }))
    const { team: place, assignee } = (await stored('issues', moved))?.data ?? {}
    assert.deepEqual({ ...found, nobody: nobody[0] === 'done', taken, first: batch[0], place, assignee }, { ...wanted, nobody: false, taken: ['done'], first: 'done', place: 'quiet', assignee: null })
  })

  test(`W3e the first person of a page stands for the owner when a work item is given to them, ${by}`, async () => {
    const open = await told(way, member, change('patch', 'issues', await holds({ team: 'studio' }), { assignee: 'mv' }))
    const closed = await told(way, member, change('patch', 'issues', await holds({ team: 'quiet' }), { assignee: 'mv' }))
    assert.deepEqual([open, closed[0] === 'done'], [['done'], false])
  })

  test(`W3e somebody who is on a work item and loses the right stays named and reads nothing, ${by}`, async () => {
    const id = await holds({ team: 'studio', assignee: admin.accountId })
    const here = await reads(admin, id)
    assert.equal(here?.data?.['assignee'], admin.accountId)
    const answers = [
      ...await told(way, member, change('patch', 'issues', id, { team: 'quiet' })),
      ...await told(way, colleague, change('patch', 'issues', id, { title: 'Changed' })),
      ...await told(way, colleague, change('put', 'issues', id, item({ team: 'quiet', title: 'Changed again', assignee: admin.accountId }))),
      ...await told(way, admin, change('patch', 'issues', id, { title: 'Not theirs any more' })),
    ]
    const assignee = (await stored('issues', id))?.data['assignee']
    const read = await reads(admin, id)
    assert.deepEqual([answers, assignee, read], [['done', 'done', 'done', 'not_found'], admin.accountId, null])
  })

  test(`W3e a wrong start of a change does not get around the place that is stored, ${by}`, async () => {
    const id = await holds({ team: 'quiet' })
    const [gives] = await told(way, member, change('patch', 'issues', id, { team: 'studio', assignee: admin.accountId }, { from: { team: 'studio' } }))
    const [writes] = await told(way, admin, change('patch', 'issues', id, { team: 'studio', title: 'Changed' }, { from: { team: 'studio' } }))
    const [right] = await told(way, colleague, change('patch', 'issues', await holds({ team: 'quiet' }), { title: 'Changed' }, { from: { title: 'Plan the visit' } }))
    const { team: place, assignee, title } = (await stored('issues', id))?.data ?? {}
    assert.deepEqual([right, gives === 'done', writes, place, assignee, title], ['done', false, 'not_found', 'quiet', null, 'Plan the visit'])
  })

  test(`W3g a write to a closed work item is answered like one to an item that is deleted or not there, ${by}`, async () => {
    const closed = await holds({ team: 'quiet' })
    const gone = await store('issues', await holds({ team: 'quiet' }), null)
    const asks: Readonly<Record<string, (id: string) => ReturnType<typeof change>>> = {
      changes: id => change('patch', 'issues', id, { title: 'Changed' }),
      'changes nothing': id => change('patch', 'issues', id, {}),
      'changes an old copy': id => change('patch', 'issues', id, { title: 'Changed' }, { baseRev: 9 }),
      'changes from a start': id => change('patch', 'issues', id, { title: 'Changed' }, { from: { title: 'Before' } }),
      'writes whole': id => change('put', 'issues', id, item({ team: 'studio' }), { baseRev: 1 }),
      deletes: id => change('delete', 'issues', id),
      'comments on': id => change('put', 'activity', next('comment'), comment(admin, id)),
      'makes one under': id => change('put', 'issues', next('new'), item({ team: 'studio', parent: id })),
    }
    const differs: string[] = []
    for (const who of [owner, admin, guest]) for (const [does, ask] of Object.entries(asks)) {
      const answers: string[] = []
      for (const id of ['nowhere', gone, closed]) {
        const sent = ask(id)
        const [answer] = await send(who, [sent])
        answers.push(JSON.stringify({ ...answer, mutationId: '' }).replaceAll(sent.id, '<id>').replaceAll(id, '<id>'))
      }
      if (new Set(answers).size > 1) differs.push(`${who.name} ${does}`)
    }
    assert.deepEqual(differs, [])
  })

  test(`W3g a repeated write tells nothing of a work item that its writer may not read any more, ${by}`, async () => {
    const repeats = async (closes: (id: string) => Promise<unknown>) => {
      const id = await holds({ team: 'studio' })
      const sent = [change('patch', 'issues', id, { title: 'Zennor' }), change('put', 'activity', next('comment'), comment(member, id, { text: 'Yarrow' }))]
      const first = (await send(member, sent)).map(({ status }) => status)
      await closes(id)
      const again = await send(member, sent)
      return { first, said: said(again), again: again.map(answer => (answer.status === 'refused' ? answer.reason : answer.status)) }
    }
    const hidden = { first: ['applied', 'applied'], said: [], again: ['not_found', 'not_found'] }
    const apart = next('apart')
    await store('teams', apart, { name: 'Apart', access: 'invite', members: [colleague.accountId], lead: null })
    const moved = await repeats(async id => store('issues', id, item({ team: apart, title: 'Zennor' })))
    const deleted = await repeats(async id => {
      await store('issues', id, item({ team: apart, title: 'Zennor' }))
      await store('issues', id, null)
    })
    assert.deepEqual({ moved, deleted }, { moved: hidden, deleted: hidden })
  })
}

test('W3a the switch of a work item for the web is set by who may read it, and answers like one that is not there', async () => {
  const found: string[] = []
  for (const who of everyone) if ((await who.ask('POST', web(await holds({ team: 'quiet', outside: true })))).status === 200) found.push(who.name)
  const closed = await holds({ team: 'quiet', outside: true })
  const answers: string[] = []
  for (const who of [owner, admin, guest, stranger]) for (const id of ['nowhere', closed]) {
    const { status, text } = await who.ask('POST', web(id))
    answers.push(`${status} ${text.includes('not_found')}`)
  }
  assert.deepEqual([found, [...new Set(answers)]], [names(team), ['404 true']])
})

test('the writer creates the item and the creator stays the same', async () => {
  const way = s.ways[1]!
  for (const who of [owner, member]) {
    const id = next('made')
    const answers = await way.send(who, [
      change('put', 'issues', id, item()),
      change('patch', 'issues', id, { creator: admin.accountId }),
      change('put', 'issues', next('other'), item({ creator: admin.accountId }))])
    assert.deepEqual(answers.map(one => one.status), ['applied', 'refused', 'refused'])
    assert.equal((await stored('issues', id))?.data['creator'], who === owner ? 'mv' : who.accountId)
  }
})

test('reviewers can read the destination and people set only their own reactions on an item', async () => {
  const id = await holds({ team: 'studio', reactions: { ok: [admin.accountId] } })
  const answers = await s.ways[1]!.send(member, [
    change('patch', 'issues', id, { team: 'quiet', reviewers: reviewers(admin) }),
    change('patch', 'issues', id, { team: 'quiet', reviewers: reviewers(colleague) }),
    change('patch', 'issues', id, { reactions: { ok: [member.accountId] } }),
    change('patch', 'issues', id, { reactions: { ok: [admin.accountId, member.accountId] } })])
  assert.deepEqual(answers.map(one => one.status), ['refused', 'applied', 'refused', 'applied'])
})

test('a deleted item stays out of sight until a reader brings it back with its revision', async () => {
  const id = await store('issues', await holds({ team: 'studio' }), null)
  const way = s.ways[1]!
  const [gone] = await way.send(member, [change('patch', 'issues', id, { title: 'Changed' })])
  assert.deepEqual(gone, { mutationId: gone?.mutationId, status: 'refused', reason: 'not_found', message: 'No record has this id.' })
  assert.deepEqual(await told(way, member, change('put', 'issues', id, item({ team: 'studio' }), { baseRev: 2 })), ['done'])
})

test('a comment and a parent follow changes made earlier in the same request', async () => {
  const id = next('parent')
  const answers = await s.ways[1]!.send(member, [
    change('put', 'issues', id, item({ team: 'quiet' })),
    change('put', 'activity', next('line'), comment(member, id)),
    change('put', 'issues', next('child'), item({ parent: id }))])
  assert.deepEqual(answers.map(one => one.status), ['applied', 'applied', 'applied'])
})

test('a move names only the new place and a refused assignment explains who can be chosen', async () => {
  const id = await holds({ team: 'studio' })
  const answers = await s.ways[1]!.send(admin, [
    change('patch', 'issues', id, { team: 'quiet' }),
    change('patch', 'issues', id, { team: 'nowhere' }),
    change('patch', 'issues', id, { assignee: guest.accountId }),
  ])
  assert.deepEqual(answers.map(one => one.status === 'refused' && one.message), [
    'You can’t move this item to the new place.',
    'You can’t move this item to the new place.',
    'Choose someone who can read this item.',
  ])
})

test('a deleted team and a missing team give the same answer to a change', async () => {
  const id = await store('teams', next('team'), { name: 'Hall', access: 'open', members: [workspace] })
  await store('teams', id, null)
  const answers = await s.ways[1]!.send(owner, [id, 'nowhere'].map(teamId => change('patch', 'teams', teamId, { name: 'Changed' })))
  const [gone, missing] = answers.map(answer => ({ ...answer, mutationId: '' }))
  assert.deepEqual(gone, missing)
})

test('the web switch names the reader who set it and guests can neither set nor clear it', async () => {
  const id = await holds({ team: 'studio', project: 'launch', outside: true })
  const gone = await store('issues', await holds({ team: 'studio', outside: true }), null)
  const ask = (who: Person, allowed: boolean, target = id, requestId = next('web')) => who.ask('POST', { path: web(target).path, body: { requestId, allowed } })
  for (const allowed of [true, false]) {
    const missing = await ask(member, allowed, 'nowhere')
    assert.equal(missing.status, 404)
    assert.equal((await ask(member, allowed, gone)).text, missing.text)
    assert.equal((await ask(guest, allowed)).status, 404)
  }
  const requestId = next('same')
  for (const who of [member, owner]) {
    const answer = await ask(who, true, id, requestId)
    assert.equal(answer.status, 200)
    const value = (await stored('issues', id))?.data['web']
    assert.equal((value as { by: string }).by, who === owner ? 'mv' : who.accountId)
    assert.deepEqual(JSON.parse(answer.text).issue.data, (await reads(who, id))?.data)
    assert.equal((await ask(guest, false)).status, 404)
    assert.deepEqual((await stored('issues', id))?.data['web'], value)
  }
  assert.equal((await ask(colleague, false)).status, 200)
  assert.equal((await stored('issues', id))?.data['web'], null)
})

test('web access stays with the person who allowed it until another person changes the work', async () => {
  const document = await store('documents', next('plan'), { owner: member.accountId, visibility: 'Workspace', body: [] })
  for (const edit of [{ title: 'Changed' }, { description: 'New words' }, { project: 'launch' }, { document }, { files: [] }]) {
    const id = await holds({ team: 'studio', outside: true })
    const request = web(id)
    assert.equal((await member.ask('POST', request)).status, 200)
    const send = s.ways[1]!.send
    const first = change('patch', 'issues', id, { title: 'By the giver' })
    assert.equal((await send(member, [first]))[0]?.status, 'applied')
    assert.ok((await stored('issues', id))?.data['web'])
    const other = change('patch', 'issues', id, edit)
    assert.equal((await send(colleague, [other]))[0]?.status, 'applied')
    assert.equal((await stored('issues', id))?.data['web'], null)
    await member.ask('POST', request)
    await send(member, [first])
    assert.equal((await stored('issues', id))?.data['web'], null)
  }
})

test('a whole item and the next edit in a batch keep web access cleared', async () => {
  const id = await holds({ team: 'studio', outside: true })
  await owner.ask('POST', web(id))
  const before = (await stored('issues', id))!.data
  const edits = [
    change('put', 'issues', id, { ...before, title: 'New title' }),
    change('patch', 'issues', id, { priority: 'high' }),
  ]
  const results = await s.ways[1]!.send(member, edits)
  assert.deepEqual(results.map(one => one.status === 'applied' && one.record.data?.['web']), [null, null])
  await s.ways[1]!.send(owner, [change('patch', 'issues', id, { title: 'By the giver' })])
  assert.equal((await stored('issues', id))?.data['web'], null)
})

test('web access applies only to work started by the person who allowed it', { todo: '6a' })

test('a whole item still needs a readable place when the team field is left out', async () => {
  const id = await holds({ team: null })
  const { team: _team, ...other } = item()
  const [answer] = await s.ways[1]!.send(member, [change('put', 'issues', id, other)])
  assert.equal(answer?.status, 'refused')
  assert.equal((await stored('issues', id))?.data['team'], null)
})

test('an older reviewer list can stay through a title edit but must be valid when changed', async () => {
  const id = await holds({ team: 'studio', reviewers: ['first'] })
  const answers = await s.ways[1]!.send(member, [
    change('patch', 'issues', id, { title: 'New title' }),
    change('patch', 'issues', id, { reviewers: ['second'] }),
  ])
  assert.deepEqual(answers.map(one => one.status), ['applied', 'refused'])
  const saved = await stored('issues', id)
  assert.equal(saved?.data['title'], 'New title')
  assert.deepEqual(saved?.data['reviewers'], ['first'])
})

for (const [index, { name }] of s.ways.entries()) {
  test(`a number already used by a readable item gives a conflict even after deletion, ${name}`, async () => {
    const setup = await workItems()
    const { send } = setup.ways[index]!
    const id = 'OPS-1'
    const make = (who: Person, title: string) => setup.change('put', 'issues', id, item({ team: 'studio', creator: who.accountId, title }), { baseRev: 0 })
    const [first] = await send(setup.member, [make(setup.member, 'First')])
    assert.ok(first?.status === 'applied')
    for (const deleted of [false, true]) {
      if (deleted) {
        const [gone] = await send(setup.member, [setup.change('delete', 'issues', id)])
        assert.equal(gone?.status, 'applied')
      }
      const record: typeof first.record = deleted ? { collection: 'issues', id, rev: 2, deleted: true, data: null } : first.record
      for (const who of [setup.colleague, setup.owner, setup.member]) {
        const write = make(who, 'Second')
        assert.deepEqual(await send(who, [write]), [{ mutationId: write.mutationId, status: 'conflict', record }])
        assert.deepEqual(await setup.stored('issues', id), deleted ? null : first.record)
      }
    }
  })

  test(`an old revision conflicts before a change of creator or a move to a closed team, ${name}`, async () => {
    const { send } = s.ways[index]!
    const id = await holds({ team: 'studio', creator: member.accountId })
    const record = await stored('issues', id)
    const writes = [{ creator: owner.accountId }, { team: 'quiet' }].map(data => change('patch', 'issues', id, data, { baseRev: 0 }))
    assert.deepEqual(await send(owner, writes), writes.map(({ mutationId }) => ({ mutationId, status: 'conflict', record })))
    assert.deepEqual(await stored('issues', id), record)
  })
}

for (const { name, send } of s.ways) {
  const people = [member, admin, owner, guest]
  const proposed = (who: Person, more: Data = {}) => item({ team: 'studio', project: 'launch', creator: who.accountId, ...more })
  const create = (who: Person, id: string, more?: Data) => change('put', 'issues', id, proposed(who, more), { baseRev: 0 })
  const closedTeam = async () => store('teams', next('closed'), { name: 'Closed', access: 'invite', members: [colleague.accountId] })

  test(`a new item must be allowed in its place even when the number is taken, ${name}`, async () => {
    const hidden = await closedTeam()
    const id = await holds({ team: hidden })
    const before = await stored('issues', id)
    for (const who of people) for (const fields of [{ team: hidden }, { assignee: stranger.accountId }, { creator: colleague.accountId }, { document: 'missing' }]) {
      const writes = [next('free'), id].map(number => create(who, number, fields))
      const answers = (await send(who, writes)).map(({ mutationId: _id, ...answer }) => answer)
      assert.equal(answers[0]?.status, 'refused')
      assert.deepEqual(answers[1], answers[0])
      assert.equal(await stored('issues', writes[0]!.id), null)
    }
    assert.deepEqual(await stored('issues', id), before)
  })

  test(`a number taken by a hidden item gives a conflict without any record, ${name}`, async () => {
    const hidden = await closedTeam()
    const live = await holds({ team: hidden })
    const gone = await store('issues', await holds({ team: hidden }), null)
    const imported = await holds({ team: 'studio', importedPrivate: true })
    const ids = [live, gone, imported]
    const rows = () => Promise.all(ids.map(id => stored('issues', id)))
    const before = await rows()
    for (const who of people) {
      const writes = ids.map(id => create(who, id))
      assert.deepEqual(await send(who, writes), writes.map(({ mutationId, id }) => ({
        mutationId, status: 'conflict', record: who === owner && id === imported ? before[2] : null,
      })))
      assert.deepEqual(await rows(), before)
    }
  })

  test(`other writes to a hidden item or comment still find nothing, ${name}`, async () => {
    const hidden = await closedTeam()
    const id = await holds({ team: hidden })
    const project = await store('projects', next('project'), { name: 'Closed', team: hidden, members: [colleague.accountId] })
    const document = await store('documents', next('document'), { owner: colleague.accountId, visibility: 'Restricted', title: 'Closed', body: [] })
    const line = await store('activity', next('line'), comment(colleague, id))
    const before = await stored('issues', id)
    for (const who of people) {
      const writes = [
        change('put', 'issues', id, proposed(who), { baseRev: 2 }),
        change('put', 'issues', id, proposed(who)),
        change('patch', 'issues', id, { title: 'Changed' }, { baseRev: 0 }),
        change('delete', 'issues', id, undefined, { baseRev: 0 }),
        change('put', 'activity', line, comment(who, id), { baseRev: 0 }),
        change('put', 'projects', project, { name: 'New', team: 'studio' }, { baseRev: 0 }),
        change('put', 'documents', document, { title: 'New', owner: who.accountId }, { baseRev: 0 }),
        ...(who === owner ? [] : [change('put', 'teams', hidden, { name: 'New', access: 'open' }, { baseRev: 0 })]),
      ]
      assert.deepEqual(await send(who, writes), writes.map(({ mutationId }) => ({ mutationId, status: 'refused', reason: 'not_found', message: 'No record has this id.' })))
    }
    assert.deepEqual(await stored('issues', id), before)
  })

  test(`a repeated number conflict shows the item only while the writer can read it, ${name}`, async () => {
    const teamId = await closedTeam()
    for (const who of people) {
      const id = await holds({ team: teamId })
      const write = create(who, id)
      const conflict = { status: 'conflict', record: null }
      assert.deepEqual(await send(who, [write]), [{ mutationId: write.mutationId, ...conflict }])
      for (const [step, open] of [false, true, false].entries()) {
        if (step) await store('issues', id, open ? proposed(who) : item({ team: teamId }))
        const before = await stored('issues', id)
        const first = open ? { ...conflict, record: before } : conflict
        assert.deepEqual(await send(who, [write]), [{ mutationId: write.mutationId, status: 'duplicate', first }])
        assert.deepEqual(await stored('issues', id), before)
      }
    }
  })
}
