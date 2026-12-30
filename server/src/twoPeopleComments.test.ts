import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Person } from './testing/addresses.ts'
import { names, workItems, type Data } from './testing/workItems.ts'

const s = await workItems()
const { workspace, owner, admin, member, colleague, guest, everyone, insiders, change, store, stored, whoDoes, next, holds } = s

const AT = '2026-12-16T10:00:00.000Z'
const line = (who: string | null, issue: string, more: Data = {}): Data => ({ issue, kind: 'comment', who, text: 'Ready', at: AT, replies: [], attach: [], ...more })
const reply = (id: string, who: Person, text = 'Agreed') => ({ id, who: who.accountId, text, at: AT, attach: [] })
const said = async (place: Data, who: string | null, more: Data = {}) => store('activity', next('comment'), line(who, await holds(place), more))

const written = async (data: { kind?: 'event'; who?: null }) => {
  const id = next('line')
  const issue = await holds({ team: 'studio' })
  const answer = await s.records.addActivity(workspace, 'server:documents', { mutationId: `documents:${next('line')}`, id, entry: { issue, kind: 'comment', who: 'legan', text: 'Ready', at: AT, attach: [], replies: [], ...data } })
  assert.equal(answer.status, 'applied')
  return id
}

type Try = readonly [name: string, data: (who: Person) => Data | null, may: readonly Person[]]

for (const way of s.ways) {
  const { name: by, send } = way

  async function whoMay(tries: readonly Try[], seed: () => Promise<string>) {
    const found: Record<string, string[]> = {}
    const wanted: Record<string, string[]> = {}
    for (const [name, make, may] of tries) {
      found[name] = await whoDoes(way, everyone, async who => {
        const [id, data] = [await seed(), make(who)]
        return data ? change('patch', 'activity', id, data) : change('delete', 'activity', id)
      })
      wanted[name] = names(may)
    }
    return { found, wanted }
  }

  test(`W3f a comment is changed by its writer, and taken away by its writer, the owner or an admin, ${by}`, async () => {
    const tries: readonly Try[] = [
      ['changes the text', () => ({ text: 'Not ready', edited: true }), [member]],
      ['gives it to another writer', () => ({ who: guest.accountId }), []],
      ['takes it away', () => null, [owner, admin, member]],
    ]
    const open = await whoMay(tries, () => said({ team: 'studio' }, member.accountId))
    const closed = await whoMay(tries, () => said({ team: 'quiet' }, member.accountId))
    assert.deepEqual([open.found, closed.found], [open.wanted, { ...closed.wanted, 'takes it away': names([member]) }])
  })

  test(`W3f a writer who may not read the work item any more changes nothing in their comment, ${by}`, async () => {
    const before = await whoMay([['changes the text', () => ({ text: 'Not ready' }), [admin]]], () => said({ team: 'studio' }, admin.accountId))
    const after = await whoMay([
      ['changes the text', () => ({ text: 'Not ready' }), []],
      ['takes it away', () => null, []],
    ], () => said({ team: 'quiet' }, admin.accountId))
    assert.deepEqual([before.found, after.found], [before.wanted, after.wanted])
  })

  test(`W3f the first person of a page stands for the owner as the writer of a comment, ${by}`, async () => {
    const { found, wanted } = await whoMay([['changes the text', () => ({ text: 'Not ready' }), [owner]]], () => said({ team: 'studio' }, 'mv'))
    assert.deepEqual(found, wanted)
  })

  test(`W3f a reply inside a comment has a writer of its own, ${by}`, async () => {
    const first = reply('first', colleague)
    const { found, wanted } = await whoMay([
      ['adds a reply', who => ({ replies: [first, reply('second', who)] }), insiders],
      ['adds a reply in the name of another', () => ({ replies: [first, reply('second', guest)] }), []],
      ['changes the reply', () => ({ replies: [{ ...first, text: 'Not agreed' }] }), [colleague]],
      ['takes the reply away', () => ({ replies: [] }), [owner, admin, colleague]],
      ['changes the comment under a reply of their own', who => ({ text: 'Not ready', replies: [first, reply('second', who)] }), [member]],
    ], () => said({ team: 'studio' }, member.accountId, { replies: [first] }))
    assert.deepEqual(found, wanted)
  })

  test(`W3f a reaction is set and taken back by its own person, ${by}`, async () => {
    const before = [colleague.accountId]
    const { found, wanted } = await whoMay([
      ['reacts', who => ({ reactions: { '👍': before, '🎉': [who.accountId] } }), insiders],
      ['reacts in the name of another', () => ({ reactions: { '👍': [...before, guest.accountId] } }), []],
      ['takes the reaction back', () => ({ reactions: { '👍': [] } }), [colleague]],
    ], () => said({ team: 'studio' }, member.accountId, { reactions: { '👍': before } }))
    assert.deepEqual(found, wanted)
  })

  test(`W3f a new comment bears the name of the person who writes it, ${by}`, async () => {
    const under = async (who: string) => whoDoes(way, insiders, async () => change('put', 'activity', next('comment'), line(who, await holds({ team: 'studio' }))))
    const own = await whoDoes(way, insiders, async who => change('put', 'activity', next('comment'), line(who.accountId, await holds({ team: 'studio' }))))
    const found = { own, another: await under(guest.accountId), legan: await under('legan'), first: await under('mv') }
    assert.deepEqual(found, { own: names(insiders), another: [], legan: [], first: names([owner]) })
  })

  test(`W3f a comment of the owner is stored under the first person of the page, ${by}`, async () => {
    const kept: unknown[] = []
    for (const who of [workspace, 'mv']) {
      const id = next('comment')
      await send(owner, [change('put', 'activity', id, line(who, await holds({ team: 'studio' })))])
      kept.push((await stored('activity', id))?.data['who'])
    }
    assert.deepEqual(kept, ['mv', 'mv'])
  })

  test(`W3f a comment stays on its work item, or goes to one that its writer may read, ${by}`, async () => {
    const [open, other, closed] = [await holds({ team: 'studio' }), await holds({ team: 'studio' }), await holds({ team: 'quiet' })]
    const found: Record<string, boolean> = {}
    for (const [name, issue] of [['open', other], ['closed', closed], ['not there', 'nowhere']] as const) {
      const id = await store('activity', next('comment'), line(admin.accountId, open))
      await send(admin, [change('patch', 'activity', id, { issue })])
      found[name] = (await stored('activity', id))?.data['issue'] === open
    }
    assert.deepEqual(found, { open: false, closed: true, 'not there': true })
  })

  test(`W3f the words of a line that the server wrote are changed by nobody, ${by}`, async () => {
    const tries: readonly Try[] = [['changes the text', () => ({ text: 'Not ready' }), []], ['gives it to themselves', who => ({ who: who.accountId, text: 'Mine' }), []]]
    const answer = await whoMay(tries, () => written({}))
    const event = await whoMay(tries, () => written({ kind: 'event', who: null }))
    const own = await whoMay([['changes the text', () => ({ text: 'Not ready' }), [member]]], () => said({ team: 'studio' }, member.accountId))
    assert.deepEqual([answer.found, event.found, own.found], [answer.wanted, event.wanted, own.wanted])
  })

  test(`W3g a write to a comment of a closed work item is answered like one to a comment that is not there, ${by}`, async () => {
    const closed = await said({ team: 'quiet' }, member.accountId)
    const gone = await store('activity', await said({ team: 'quiet' }, member.accountId), null)
    const differs: string[] = []
    for (const who of [owner, admin, guest]) for (const [does, op, data, more] of [
      ['changes', 'patch', { text: 'Not ready' }, {}], ['changes an old copy', 'patch', { text: 'Not ready' }, { baseRev: 9 }], ['takes away', 'delete', undefined, {}],
    ] as const) {
      const answers: string[] = []
      for (const id of ['nowhere', gone, closed]) {
        const [answer] = await send(who, [change(op, 'activity', id, data, more)])
        answers.push(JSON.stringify({ ...answer, mutationId: '' }).replaceAll(id, '<id>'))
      }
      if (new Set(answers).size > 1) differs.push(`${who.name} ${does}`)
    }
    const [own] = await s.told(way, member, change('patch', 'activity', closed, { text: 'Not ready' }))
    assert.deepEqual([differs, own], [[], 'done'])
  })
}

test('a page can add a session and a known status for Legan and leaves those lines intact', async () => {
  const issue = await holds({ team: 'studio' })
  const way = s.ways[1]!
  const add = (data: Data, id = next('line')) => change('put', 'activity', id, { issue, who: 'legan', at: AT, ...data })
  const event = next('status')
  const session = next('session')
  const answers = await way.send(member, [
    add({ kind: 'session', session: next('run') }, session),
    add({ kind: 'event', text: 'changed status to In Progress' }, event),
    add({ kind: 'event', text: 'changed status to Something else' }),
    add({ kind: 'session', session: next('run'), text: 'Ready' }),
    change('patch', 'activity', event, { text: 'Changed' }),
    change('delete', 'activity', session),
    change('delete', 'activity', event),
  ])
  assert.deepEqual(answers.map(one => one.status), ['applied', 'applied', 'refused', 'refused', 'refused', 'refused', 'refused'])
})

test('a received comment keeps its words and its writer or a moderator can remove it', async () => {
  const source = { kind: 'mail', from: 'sender', name: null }
  for (const who of insiders) {
    const id = await said({ team: 'studio' }, member.accountId, { source })
    const answers = await s.ways[1]!.send(who, [change('patch', 'activity', id, { text: 'Changed' }), change('delete', 'activity', id)])
    assert.deepEqual(answers.map(one => one.status), ['refused', who === colleague ? 'refused' : 'applied'])
  }
})

test('a new comment names only a document the writer can read', async () => {
  const issue = await holds({ team: 'studio' })
  const document = await store('documents', next('own'), { owner: member.accountId, visibility: 'Restricted', title: 'Plan', body: [] })
  for (const who of [member, admin]) {
    const [answer] = await s.ways[1]!.send(who, [change('put', 'activity', next('line'), line(who.accountId, issue, { document }))])
    assert.equal(answer?.status, who === member ? 'applied' : 'refused')
  }
})

test('readers may clear the unsent mark on incoming mail and only moderators remove it', async () => {
  const source = { kind: 'mail', from: 'sender', name: null }
  for (const who of insiders) {
    const id = await said({ team: 'studio' }, null, { source, unsent: true })
    const answers = await s.ways[1]!.send(who, [
      change('patch', 'activity', id, { text: 'Changed', unsent: null }),
      change('patch', 'activity', id, { unsent: null }),
      change('delete', 'activity', id),
    ])
    assert.deepEqual(answers.map(one => one.status), ['refused', 'applied', who === owner || who === admin ? 'applied' : 'refused'])
  }
})

test('a person adds events in their own name and even a moderator leaves the event intact', async () => {
  const issue = await holds({ team: 'studio' })
  const id = next('event')
  const way = s.ways[1]!
  const answers = await way.send(member, [
    change('put', 'activity', id, { issue, who: member.accountId, kind: 'event', text: 'Created' }),
    change('put', 'activity', next('event'), { issue, who: admin.accountId, kind: 'event', text: 'Created' }),
    change('patch', 'activity', id, { text: 'Edited' }),
  ])
  assert.deepEqual(answers.map(one => one.status), ['applied', 'refused', 'refused'])
  assert.equal((await way.send(owner, [change('delete', 'activity', id)]))[0]?.status, 'refused')
})

test('a writer or moderator can restore a removed comment exactly as it was', async () => {
  const issue = await holds({ team: 'studio' })
  const way = s.ways[1]!
  for (const author of [member.accountId, null]) {
    const data = line(author, issue, { replies: [reply('one', member)], reactions: { ok: [member.accountId] }, ...(!author && { source: { kind: 'mail', from: 'sender', name: null } }) })
    for (const who of insiders) {
      const id = await store('activity', next('comment'), data)
      await way.send(owner, [change('delete', 'activity', id)])
      for (const edits of [{ text: 'New' }, { replies: [] }, { reactions: {} }]) {
        const [answer] = await way.send(who, [change('put', 'activity', id, { ...data, ...edits })])
        assert.equal(answer?.status === 'refused' && answer.reason, 'not_found')
      }
      const [answer] = await way.send(who, [change('put', 'activity', id, data, { baseRev: 2 })])
      const allowed = who === owner || who === admin || who.accountId === author
      assert.equal(answer?.status === 'refused' ? answer.reason : answer?.status, allowed ? 'applied' : 'not_found')
    }
  }
})

test('restoring a removed comment requires access to the item at the time of undo', async () => {
  const issue = await holds({ team: 'studio' })
  const data = line(member.accountId, issue)
  const id = await store('activity', next('comment'), data)
  const way = s.ways[1]!
  await way.send(owner, [change('delete', 'activity', id)])
  const team = await store('teams', next('private'), { name: 'Studio', access: 'invite', members: [colleague.accountId] })
  await store('issues', issue, s.item({ team }))
  for (const who of [owner, admin, member]) {
    const [answer] = await way.send(who, [change('put', 'activity', id, data, { baseRev: 2 })])
    assert.deepEqual(answer, { mutationId: answer?.mutationId, status: 'refused', reason: 'not_found', message: 'No record has this id.' })
  }
  assert.equal(await stored('activity', id), null)
})

test('a session line belongs to the same work item as its session', async () => {
  const issue = await holds({ team: 'studio' })
  const other = await holds({ team: 'studio' })
  const session = next('known')
  const [made] = await s.records.mutate<string>(workspace, 'server:runs', [{ mutationId: `runs:${session}`, collection: 'agentSessions', op: 'put', id: session, data: { issue } }])
  assert.equal(made?.status, 'applied')
  const answers = await s.ways[1]!.send(member, [issue, other].map(id => change('put', 'activity', next('line'), { issue: id, who: 'legan', kind: 'session', session, at: AT })))
  assert.deepEqual(answers.map(one => one.status), ['applied', 'refused'])
})

test('readers reply and react to Legan and incoming messages without changing the original comment', async () => {
  const source = { kind: 'mail', from: 'sender', name: null }
  const send = s.ways[1]!.send
  const issue = await holds({ team: 'studio', project: 'launch' })
  for (const original of [
    line('legan', issue, { session: 'session', run: 'run' }),
    line(null, issue, { source, outside: true, unsent: true }),
    line(member.accountId, issue, { source, outside: true, delivery: { outcome: 'sent' } }),
  ]) for (const who of everyone) {
    const id = await store('activity', next('comment'), original)
    const other = who === colleague ? member : colleague
    const patch = (data: Data) => change('patch', 'activity', id, data)
    const own = { replies: [reply('first', who)] }
    const answers = await send(who, [
      patch({ ...own, text: 'Changed' }),
      patch({ replies: [reply('first', other)] }),
      patch({ reactions: { ok: [other.accountId] } }),
      patch(own),
      patch({ replies: [reply('first', who, 'Updated')] }),
      patch({ reactions: { ok: [who.accountId] } }),
      patch({ reactions: {} }),
      patch({ replies: [] }),
    ])
    assert.deepEqual(answers.map(one => one.status), ['refused', 'refused', 'refused', 'applied', 'applied', 'applied', 'applied', 'applied'])
    assert.deepEqual((await stored('activity', id))?.data, { ...original, reactions: {} })
    await send(other, [patch({ replies: [reply('second', other)] })])
    const [removed] = await send(who, [patch({ replies: [] })])
    assert.equal(removed?.status, who === owner || who === admin ? 'applied' : 'refused')
  }
})

test('an event or a session takes no replies and clearing the mail mark is a separate change', async () => {
  for (const data of [{ kind: 'event', who: 'legan' }, { kind: 'session', who: 'legan', session: 'session' }, { source: { kind: 'mail' }, unsent: true }]) {
    const id = await said({ team: 'studio' }, null, data)
    const edits = { replies: [reply('first', member)], ...('unsent' in data && { unsent: null }) }
    const [answer] = await s.ways[1]!.send(member, [change('patch', 'activity', id, edits)])
    assert.equal(answer?.status, 'refused')
  }
})

for (const { name, send } of s.ways) test(`events and session lines carry neither replies nor reactions, ${name}`, async () => {
  const issue = await holds({ team: 'studio' })
  const session = next('session')
  const lines = [
    { issue, kind: 'event', who: member.accountId, text: 'Created' },
    { issue, kind: 'event', who: 'legan', text: 'changed status to In Progress' },
    { issue, kind: 'session', who: 'legan', session },
  ]
  const extras = [member, colleague].flatMap(who => [{ replies: [reply('first', who)] }, { reactions: { ok: [who.accountId] } }])
  const sent = lines.flatMap(entry => extras.map(extra => change('put', 'activity', next('line'), { ...entry, ...extra })))
  const answers = await send(member, sent)
  assert.deepEqual(answers.map(one => one.status === 'refused' && one.reason), sent.map(() => 'forbidden'))
  for (const { id } of sent) assert.equal(await stored('activity', id), null)
  for (const entry of lines) {
    const id = next('line')
    const [made] = await send(member, [change('put', 'activity', id, entry)])
    assert.equal(made?.status, 'applied')
    const edits = await send(member, extras.map(extra => change('patch', 'activity', id, extra)))
    assert.deepEqual(edits.map(one => one.status), extras.map(() => 'refused'))
    assert.deepEqual((await stored('activity', id))?.data, entry)
  }
})

for (const { name, send } of s.ways) {
  test(`comment edits, replies and reactions return the saved record even on a repeat, ${name}`, async () => {
    const issue = await holds({ team: 'studio' })
    const id = next('comment')
    let rev = 0
    for (const write of [
      change('put', 'activity', id, line(member.accountId, issue)),
      change('patch', 'activity', id, { text: 'Edited' }),
      change('patch', 'activity', id, { replies: [reply('first', member)] }),
      change('patch', 'activity', id, { reactions: { ok: [member.accountId] } }),
      change('delete', 'activity', id),
    ]) {
      const [answer] = await send(member, [write])
      const row = await stored('activity', id)
      rev++
      if (write.op !== 'delete') assert.equal(row?.rev, rev)
      const record = { collection: 'activity', id, data: row?.data ?? null, rev, deleted: write.op === 'delete' }
      const first = { status: 'applied', ...(name !== 'through the address' && { seq: 0 }), record }
      assert.deepEqual(answer, { mutationId: write.mutationId, ...first })
      assert.deepEqual(await send(member, [write]), [{ mutationId: write.mutationId, status: 'duplicate', first }])
    }
  })

  test(`a reader sees the current comment after a conflict or a forbidden edit, ${name}`, async () => {
    const id = await said({ team: 'studio' }, member.accountId)
    await send(member, [change('patch', 'activity', id, { text: 'Edited' })])
    const record = { collection: 'activity', id, ...await stored('activity', id), deleted: false }
    const late = change('patch', 'activity', id, { text: 'Late' }, { baseRev: 1 })
    assert.deepEqual(await send(member, [late]), [{ mutationId: late.mutationId, status: 'conflict', record }])
    const [other] = await send(colleague, [change('patch', 'activity', id, { text: 'Changed' })])
    assert.ok(other?.status === 'refused')
    assert.equal(other.reason, 'forbidden')
    assert.deepEqual(other.record, record)
  })

  test(`a repeated comment follows its item when the item moves or disappears, ${name}`, async () => {
    const issues = await Promise.all(['open', 'moved', 'deleted'].map(() => holds({ team: 'studio' })))
    const writes = issues.map(issue => change('put', 'activity', next('comment'), line(admin.accountId, issue)))
    const first = await send(admin, writes)
    assert.deepEqual(first.map(answer => answer.status), ['applied', 'applied', 'applied'])
    await store('issues', issues[1]!, s.item({ team: 'quiet' }))
    await store('issues', issues[2]!, null)
    const edits = [writes[1]!.id, next('missing')].map(id => change('patch', 'activity', id, { text: 'Edited' }))
    const [open, ...hidden] = await send(admin, [...writes, ...edits])
    assert.ok(open?.status === 'duplicate' && open.first.status === 'applied')
    assert.deepEqual(open.first.record.data, writes[0]!.data)
    for (const answer of hidden) assert.deepEqual(answer, { mutationId: answer.mutationId, status: 'refused', reason: 'not_found', message: 'No record has this id.' })
  })
}

for (const { name, send } of s.ways) {
  test(`a comment on a restricted document stays hidden even when its item is open, ${name}`, async () => {
    const document = await store('documents', next('plan'), { owner: colleague.accountId, visibility: 'Restricted', title: 'Plan', body: [] })
    const id = await said({ team: 'studio' }, 'legan', { document, text: 'Private notes' })
    const before = await stored('activity', id)
    const own = { replies: [reply('first', member)] }
    const writes = (target: string) => [
      change('patch', 'activity', target, { text: 'Changed' }),
      change('patch', 'activity', target, own, { baseRev: 0 }),
      change('patch', 'activity', target, own),
      change('patch', 'activity', target, { reactions: { ok: [member.accountId] } }),
      change('delete', 'activity', target),
    ]
    const answers = async (target: string) => (await send(member, writes(target))).map(({ mutationId: _id, ...answer }) => answer)
    const missing = await answers(next('missing'))
    assert.deepEqual(missing, missing.map(() => ({ status: 'refused', reason: 'not_found', message: 'No record has this id.' })))
    assert.deepEqual(await answers(id), missing)
    assert.deepEqual(await stored('activity', id), before)
  })

  test(`a reply comes back with its comment until the linked document closes, ${name}`, async () => {
    const plan = { owner: colleague.accountId, visibility: 'Restricted', title: 'Plan', body: [] }
    const document = await store('documents', next('plan'), { ...plan, access: [{ person: member.accountId, role: 'Can view' }] })
    const id = await said({ team: 'studio' }, 'legan', { document })
    const write = change('patch', 'activity', id, { replies: [reply('first', member)] })
    const [answer] = await send(member, [write])
    assert.ok(answer?.status === 'applied')
    assert.deepEqual(answer.record, { collection: 'activity', id, ...await stored('activity', id), deleted: false })
    await store('documents', document, { ...plan, access: [] })
    assert.deepEqual(await send(member, [write]), [{ mutationId: write.mutationId, status: 'refused', reason: 'not_found', message: 'No record has this id.' }])
  })
}

for (const { name, send } of s.ways) test(`a reader with an old copy gets a conflict before an edit to another person’s comment, ${name}`, async () => {
  const id = await said({ team: 'studio' }, member.accountId)
  const original = await stored('activity', id)
  for (const deleted of [false, true]) {
    if (deleted) await store('activity', id, null)
    const record = deleted ? { collection: 'activity', id, rev: 2, deleted: true, data: null } : original
    const write = change('patch', 'activity', id, { text: 'Changed' }, { baseRev: deleted ? 1 : 0 })
    assert.deepEqual(await send(colleague, [write]), [{ mutationId: write.mutationId, status: 'conflict', record }])
    assert.deepEqual(await stored('activity', id), deleted ? null : original)
  }
})
