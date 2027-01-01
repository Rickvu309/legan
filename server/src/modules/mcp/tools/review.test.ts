import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { WorkEvidence } from '../../../../../shared/index.ts'
import { builtFrom } from '../../factory/testing/builtFrom.ts'
import { MISSING } from '../scope.ts'
import { AT, CRITERIA, evidence, factoryDesk } from '../testing/factoryDesk.ts'
import { factOf } from '../testing/office.ts'
import type { Sent } from '../answers.ts'

const verdicts = CRITERIA.map(({ id }) => ({ id, verdict: 'met', reason: 'One reminder in the check.' }))
const accept = { id: 'WO-1:1', decision: 'accept', criteria: verdicts }
const changes = { ...accept, decision: 'request_changes', note: 'Show the reminder.' }
const refused = (answer: Sent, words: RegExp) => {
  assert.equal(answer.isError, true, answer.content[0].text)
  assert.match(answer.content[0].text, words)
}

async function desk(t: TestContext, fields: Partial<WorkEvidence> = {}) {
  const d = await factoryDesk(t)
  const { order } = await d.plan('launch')
  const patch = await d.upload('+one'.repeat(11000))
  const shown = evidence({ patch, ...fields })
  const id = await d.build('launch', order, { shown })
  await d.save('patch', 'workAttempts', id, { checks: [], pins: order.pins })
  const patchPage = (n: number, by = d.full) => d.readOne(id, `patch.${n}.${patch}`, by)
  const read = async (by = d.full) => {
    await d.readOne(id, undefined, by)
    if (shown.patch) for (let n = 1; n <= 3; n++) await patchPage(n, by)
  }
  const review = (more: object = {}) => d.full.use('review_work', { ...accept, ...more })
  return { ...d, order, id, patchPage, read, review, shown }
}

test('only Full control can review or deliver, including by name', async t => {
  const d = await desk(t)
  for (const name of ['review_work', 'deliver_work']) {
    assert.ok((await d.full.offered()).includes(name))
    for (const level of ['read', 'suggest', 'act'] as const) {
      const by = await d.connect(d.owner, { level })
      assert.ok(!(await by.offered()).includes(name))
      refused(await by.use(name, accept), /no such tool/)
    }
  }
})

test('each page belongs to this connection and this attempt, and a repeat keeps the first verdicts', async t => {
  const d = await desk(t)
  await d.read(d.near)
  await d.readOne(d.id)
  await d.patchPage(1)
  await d.patchPage(3)
  refused(await d.review(), /page 2/)
  await d.patchPage(2)
  const first = await d.review({ request_id: 'once' })
  const id = String(factOf(first)['id'])
  const row = (await d.records.get(d.place, 'workReviews', id))?.data
  assert.deepEqual(row?.agent, { id: d.full.id, name: 'Stand-in' })
  assert.deepEqual(row?.criteria, verdicts.map(({ id: key, verdict, reason }) => ({ id: key, verdict, note: reason })))
  assert.deepEqual(await d.review({ request_id: 'once' }), first)
  assert.equal((await d.review({ ...changes, request_id: 'once' })).isError, true)
  assert.deepEqual(await d.records.everyId(d.place, 'workReviews'), [id])
})

test('a review needs exactly one reasoned verdict per criterion and accepts no claims of proof', async t => {
  const d = await desk(t)
  await d.read()
  for (const more of [{ acceptUnproved: true }, { changesShown: true }, { checkedAt: AT }, { criteria: [] }, { criteria: [verdicts[0], verdicts[0]] }, { criteria: [verdicts[0], { ...verdicts[1], id: 'unknown' }] }, { criteria: [verdicts[0], { ...verdicts[1], reason: ' ' }] }]) {
    const answer = await d.review(more)
    assert.equal(answer.isError, true)
    if ('acceptUnproved' in more) assert.match(answer.content[0].text, /acceptUnproved|unknown|unrecognized/i)
  }
  assert.deepEqual(await d.records.everyId(d.place, 'workReviews'), [])
})

const gaps: [string, Partial<WorkEvidence>, RegExp][] = [
  ['no check', { checks: [] }, /no check/i],
  ['failed check', { checks: [{ ...evidence().checks[0]!, status: 'failed', exitCode: 1 }] }, /failed/],
  ['doubtful check', { checks: [{ ...evidence().checks[0]!, reason: 'Look again.' }] }, /needed a look/],
  ['weak tests', { without: { result: 'pass', log: null } }, /without/],
  ['unseen file', { files: [{ path: 'picture', change: 'added', added: null, removed: null }] }, /no text/],
  ['unread tests', { unread: { files: ['test'] } }, /couldn’t read/],
  ['cut patch', { patchTruncated: true }, /whole change/],
  ['unmet criterion', {}, /not met/i],
  ['possible key', { redacted: true }, /looks like a key/],
]

for (const [name, more, words] of gaps) test(`accepting with ${name} explains the gap and links the person to review`, async t => {
  const d = await desk(t, more)
  await d.read()
  const answer = await d.review(name === 'unmet criterion' ? { criteria: verdicts.map(one => ({ ...one, verdict: 'unmet' })) } : {})
  refused(answer, words)
  assert.match(answer.content[0].text, /https?:\/\/\S+\/work-order\/WO-1\/review/)
  assert.deepEqual(await d.records.everyId(d.place, 'workReviews'), [])
})

test('a possible key allows a request for changes, which starts nothing', async t => {
  const d = await desk(t, { redacted: true })
  await d.read()
  const id = String(factOf(await d.review(changes))['id'])
  assert.equal((await d.records.get(d.place, 'workReviews', id))?.data?.decision, 'changes_requested')
  assert.deepEqual(await d.records.everyId(d.place, 'workAttempts'), [d.id])
  assert.deepEqual(await d.records.everyId(d.place, 'workDeliveries'), [])
})

test('the write checks the latest attempt, review, results and access again', async t => {
  const d = await desk(t)
  await d.read()
  const during = async (work: () => Promise<unknown>, words: RegExp) => {
    d.halfway.reached = async () => void await work()
    refused(await d.review(), words)
  }
  await during(() => d.turn(false), /factory is off/)
  await d.turn(true)
  await during(() => d.full.narrow({ level: 'act' }), /no such tool/)
  await d.full.narrow({ level: 'full' })
  await during(() => d.full.narrow({ repositories: [] }), /repository/)
  await d.full.narrow({ repositories: 'all' })
  await during(() => d.full.narrow({ projects: ['later'] }), new RegExp(MISSING))
  await d.full.narrow({ projects: 'all' })
  await during(() => d.save('patch', 'workOrders', d.order.id, { latestAttempt: `${d.order.id}:2` }), /newer/i)
  await d.save('patch', 'workOrders', d.order.id, { latestAttempt: d.id })
  await during(() => d.save('patch', 'workAttempts', d.id, { evidence: { ...d.shown, again: { at: AT } } }), /results/i)
  await d.readOne(d.id)
  await during(() => d.page(`/attempts/${d.id}/review`, { after: null, checkedAt: AT, decision: 'changes_requested', changesShown: true, note: 'Again' }), /review/i)
  await during(() => d.full.end(), /connection has ended/)
})

test('two connections cannot both replace the same review', async t => {
  const d = await desk(t)
  await d.read()
  await d.read(d.near)
  const replies = await Promise.all([d.review(), d.near.use('review_work', changes)])
  assert.equal(replies.filter(one => !one.isError).length, 1)
  assert.equal((await d.records.everyId(d.place, 'workReviews')).length, 1)
})

async function finished(t: TestContext) {
  const s = await builtFrom({ mcp: { mode: 'on', host: 'mcp.legan.test' } })
  const d = await factoryDesk(t, { studio: s })
  const order = await s.add()
  const id = `${order}:1`
  await s.make(`/factory/work-orders/${order}/attempts`, { pick: s.pick })
  const claim = async () => {
    const [run] = await s.desk.claim()
    assert.ok(run)
    return run
  }
  const build = await claim()
  assert.equal(await s.built(build), 200)
  const attempt = await d.records.get(s.person.accountId, 'workAttempts', id)
  const proof = attempt?.data?.evidence
  assert.ok(proof?.patch)
  return { s, d, id, claim, proof }
}

test('delivery refuses a possible key even after the person accepted the change', async t => {
  const { s, d, id, proof } = await finished(t)
  await d.save('patch', 'workAttempts', id, { evidence: { ...proof, redacted: true } })
  const review = await s.make(`/factory/attempts/${id}/review`, { after: null, decision: 'accepted', changesShown: true, acceptUnproved: true })
  await d.readOne(id)
  await d.readOne(id, `patch.1.${proof.patch}`)
  refused(await d.full.use('deliver_work', { id, review }), /looks like a key/)
  assert.deepEqual(await s.desk.claim(), [])
})

test('a delivery returns before the computer runs, wait reports failure and a fresh request can retry without merging', async t => {
  const { s, d, id, claim, proof: { patch } } = await finished(t)
  await d.readOne(id)
  await d.readOne(id, `patch.1.${patch}`)
  const review = factOf(await d.full.use('review_work', { ...accept, id, criteria: verdicts.slice(0, 1) }))['id']
  const deliver = (request_id: string) => d.full.use('deliver_work', { id, review, request_id })
  refused(await deliver('unread'), /results/)
  await d.readOne(id)
  d.halfway.reached = async () => d.full.narrow({ repositories: [] })
  refused(await deliver('withdrawn'), /repository/)
  await d.full.narrow({ repositories: 'all' })
  d.halfway.reached = async () => {}
  const first = await deliver('first')
  const delivery = factOf(first)['id']
  const queued = await d.records.get(s.person.accountId, 'workDeliveries', String(delivery))
  assert.deepEqual(queued?.data?.startedBy, { by: s.person.accountId, agent: { id: d.full.id, name: 'Stand-in' } })
  const wait = async (one: unknown) => (await d.full.use('wait', { id: one })).content[0].text
  assert.match(await wait(delivery), /queued/)
  const run = await claim()
  assert.equal(run.work?.action, 'deliver')
  assert.doesNotMatch(JSON.stringify(run.work), new RegExp(`Stand-in|${s.person.accountId}|${d.full.id}|One reminder in the check`))
  assert.equal(await s.desk.report(run, [{ seq: 1, type: 'failed', error: 'Offline.', reason: 'github_unreachable' }]), 200)
  assert.match(await wait(delivery), /github_unreachable/)
  assert.deepEqual(await deliver('first'), first)
  const second = factOf(await deliver('second'))['id']
  assert.notEqual(second, delivery)
  assert.equal(await s.opened(await claim(), 'open'), 200)
  assert.match(await wait(second), /github.com\/Kestrel\/client-portal\/pull\/7/i)
  assert.deepEqual(await s.desk.claim(), [])
})

test('the same patch on a newer attempt needs its own reading', async t => {
  const d = await desk(t)
  await d.read()
  const id = `${d.order.id}:2`
  const first = await d.records.get(d.place, 'workAttempts', d.id)
  assert.ok(first?.data)
  await d.save('put', 'workAttempts', id, { ...first.data, id, n: 2 })
  await d.save('patch', 'workOrders', d.order.id, { latestAttempt: id, attempts: 2 })
  await d.readOne(id)
  refused(await d.review({ id }), /page 1/)
  refused(await d.review(), /newer/)
})

test('refusals leave hidden steps, expected results and other projects out', async t => {
  const d = await desk(t)
  await d.read()
  await d.save('patch', 'workOrders', d.order.id, { tests: { how: 'included', cases: ['tcs_hidden'] } })
  await d.save('patch', 'workAttempts', d.id, { criteria: [{ id: 'c1', text: 'Open the saffron door' }, { id: 'c2', text: 'The violet lamp is lit' }] })
  const result = await d.review({ criteria: verdicts.map(one => ({ ...one, verdict: 'unmet' })) })
  refused(result, /left out/)
  assert.doesNotMatch(JSON.stringify(result), /saffron|violet|hidden/)
  await d.full.narrow({ projects: ['later'] })
  assert.deepEqual(await d.review(), await d.review({ id: 'WO-9:1' }))
})

test('a connection checks the repository of the attempt even if the order is allowed', async t => {
  const d = await desk(t)
  await d.read()
  await d.full.narrow({ repositories: [d.shown.repository] })
  await d.save('patch', 'workAttempts', d.id, { repository: 'github.com/kestrel/other' })
  refused(await d.review(), /repository/)
})

test('even without evidence, requesting changes requires a reading of the finished attempt', async t => {
  const d = await desk(t)
  await d.save('patch', 'workAttempts', d.id, { evidence: null })
  refused(await d.review(changes), /read/i)
  await d.readOne(d.id)
  refused(await d.review(), /no evidence/i)
  factOf(await d.review(changes))
})

test('new wording of a criterion invalidates a reading with the same ids', async t => {
  const d = await desk(t)
  await d.read()
  await d.save('patch', 'workAttempts', d.id, { criteria: CRITERIA.map(one => ({ ...one, text: 'New wording' })) })
  refused(await d.review(), /read/i)
})

for (const field of ['id', 'note']) test(`a changed review ${field} requires reading even with identical verdicts`, async t => {
  const d = await desk(t)
  await d.read()
  const first = String(factOf(await d.review(changes))['id'])
  await d.readOne(d.id)
  let after = first
  if (field === 'id') after = String(factOf(await d.review({ ...changes, after: first }))['id'])
  else await d.save('patch', 'workReviews', first, { note: 'Again' })
  refused(await d.review({ after }), /read/i)
  await d.readOne(d.id)
  factOf(await d.review({ after }))
})

const sample = ['gh', 'p_', 'FAKE'.repeat(9)].join('')
for (const field of ['title', 'outOfScope', 'files', 'criteria', 'feedback', 'reason']) {
  test(`a possible key in ${field} prevents agent acceptance`, async t => {
    const d = await desk(t)
    const more = field === 'files' ? { evidence: { ...d.shown, files: [{ path: sample, added: 1, removed: 0, change: 'added' }] } }
      : field === 'criteria' ? { criteria: CRITERIA.map(one => ({ ...one, text: sample })) }
        : field === 'feedback' ? { feedback: [{ attempt: 1, note: sample, unmet: [] }] }
          : { [field]: sample }
    if (field !== 'reason') await d.save('patch', 'workAttempts', d.id, more)
    await d.read()
    const answer = await d.review(field === 'reason' ? { criteria: verdicts.map(one => ({ ...one, reason: sample })) } : {})
    refused(answer, /looks like a key/)
    assert.ok(!JSON.stringify(answer).includes(sample))
    assert.deepEqual(await d.records.everyId(d.place, 'workReviews'), [])
    factOf(await d.review(changes))
  })
}

for (const field of ['title', 'outOfScope', 'files', 'criteria', 'feedback', 'unproved', 'saved', 'current']) {
  test(`delivery checks ${field} independently after the person accepts`, async t => {
    const { s, d, id, proof } = await finished(t)
    const criteria = [{ id: 'c1', verdict: 'met' }]
    const noChecks = { evidence: { ...proof, checks: [] } }
    if (field === 'saved') await d.save('patch', 'workAttempts', id, noChecks)
    if (field === 'title' || field === 'outOfScope') await d.save('patch', 'workAttempts', id, { [field]: sample })
    if (field === 'criteria') await d.save('patch', 'workAttempts', id, { criteria: [{ id: 'c1', text: sample }] })
    if (field === 'feedback') await d.save('patch', 'workAttempts', id, { feedback: [{ attempt: 1, note: 'Again', unmet: [sample] }] })
    if (field === 'files') await d.save('patch', 'workAttempts', id, { evidence: { ...proof, files: [{ path: sample, added: 1, removed: 0, change: 'added' }] } })
    const review = await s.make(`/factory/attempts/${id}/review`, { after: null, decision: 'accepted', changesShown: true, acceptUnproved: true, criteria: field === 'unproved' ? [] : criteria })
    if (field === 'saved') await d.save('patch', 'workAttempts', id, { evidence: proof })
    if (field === 'current') await d.save('patch', 'workAttempts', id, noChecks)
    await d.readOne(id)
    await d.readOne(id, `patch.1.${proof.patch}`)
    const answer = await d.full.use('deliver_work', { id, review })
    refused(answer, ['saved', 'current', 'unproved'].includes(field) ? /not proved/ : /looks like a key/)
    assert.ok(!JSON.stringify(answer).includes(sample))
    assert.deepEqual(await s.desk.claim(), [])
  })
}

test('delivery keeps a name written in the title and adds no attribution', async t => {
  const { d, id, proof, claim } = await finished(t)
  await d.save('patch', 'workAttempts', id, { title: 'Update Stand-in' })
  await d.readOne(id)
  await d.readOne(id, `patch.1.${proof.patch}`)
  const review = factOf(await d.full.use('review_work', { ...accept, id, criteria: verdicts.slice(0, 1) }))['id']
  await d.readOne(id)
  factOf(await d.full.use('deliver_work', { id, review }))
  const { work } = await claim()
  assert.ok(work?.action === 'deliver')
  assert.match(work.title, /^WO-\d+ Update Stand-in$/)
  assert.doesNotMatch(work.body, /Stand-in/)
})

test('the person can still accept and deliver the same title on the page', async t => {
  const { s, d, id, claim } = await finished(t)
  await d.save('patch', 'workAttempts', id, { title: sample })
  await s.make(`/factory/attempts/${id}/review`, { after: null, decision: 'accepted', changesShown: true, criteria: [{ id: 'c1', verdict: 'met' }] })
  await s.make(`/factory/attempts/${id}/deliver`, {})
  const { work } = await claim()
  assert.ok(work?.action === 'deliver' && work.title.endsWith(sample))
})
test('reading history on a finished attempt without evidence', async t => {
  const d = await desk(t)
  await d.save('patch', 'workAttempts', d.id, { evidence: null })
  refused(await d.review(), /read/i)
  const result = await d.review(changes)
  const rows = await d.records.everyId(d.place, 'workReviews')
  assert.deepEqual([result.isError, rows.length], [true, 0])
})

test('a person decides on an attempt without evidence', async t => {
  const { s, d, id } = await finished(t)
  await d.save('patch', 'workAttempts', id, { evidence: null })
  const review = await s.make(`/factory/attempts/${id}/review`, { after: null, decision: 'accepted', changesShown: true, acceptUnproved: true })
  refused(await d.full.use('deliver_work', { id, review }), /nothing to deliver/)
})

test('each criterion is read as it stands', async t => {
  const d = await desk(t)
  await d.read()
  await d.save('patch', 'workAttempts', d.id, { criteria: CRITERIA.map(one => ({ ...one, text: 'New wording' })) })
  refused(await d.review(), /read/i)
})

test('each review has its own reading', async t => {
  const d = await desk(t)
  await d.read()
  const first = factOf(await d.review(changes))['id']
  await d.readOne(d.id)
  const after = factOf(await d.review({ ...changes, after: first, note: 'Again' }))['id']
  refused(await d.review({ after }), /read/i)
})

test('reads expire and reasons have a bound', async t => {
  const d = await desk(t)
  await d.read()
  refused(await d.review({ criteria: verdicts.map(one => ({ ...one, reason: 'x'.repeat(2001) })) }), /./)
  await d.c.db.query("update mcp_served set served_at = served_at - interval '25 hours' where record_id = $1", [d.id])
  refused(await d.review(), /page 1/)
})

for (const place of ['title', 'outOfScope', 'files', 'reason', 'patch', 'pages', 'lines']) test(`review of ${place}`, async t => {
  const d = await desk(t)
  const content = place === 'pages' ? '+'.repeat(15990) + sample : place === 'lines' ? sample.slice(0, 10) + '\n+' + sample.slice(10) : '+' + sample
  const patch = ['patch', 'pages', 'lines'].includes(place) ? await d.upload(content) : d.shown.patch
  const files = place === 'files' ? [{ path: sample, added: 1, removed: 0, change: 'added' }] : d.shown.files
  await d.save('patch', 'workAttempts', d.id, { evidence: { ...d.shown, patch, files }, ...(['title', 'outOfScope'].includes(place) && { [place]: sample }) })
  await d.readOne(d.id)
  for (let page = 1; page <= 3; page++) await d.full.use('read', { ids: [d.id], from: `patch.${page}.${patch}` })
  refused(await d.review(place === 'reason' ? { criteria: verdicts.map(one => ({ ...one, reason: sample })) } : {}), /key|page/i)
})

for (const place of ['title', 'outOfScope', 'files', 'again', 'unproved']) test(`delivery of ${place}`, async t => {
  const { s, d, id, proof, claim } = await finished(t)
  const files = place === 'files' ? [{ path: sample, added: 1, removed: 0, change: 'added' }] : proof.files
  await d.save('patch', 'workAttempts', id, { evidence: { ...proof, files }, ...(['title', 'outOfScope'].includes(place) && { [place === 'agent' ? 'title' : place]: sample }) })
  const review = await s.make(`/factory/attempts/${id}/review`, { after: null, decision: 'accepted', changesShown: true, acceptUnproved: true, criteria: place === 'unproved' ? [] : [{ id: 'c1', verdict: 'met' }] })
  if (place === 'again') await d.save('patch', 'workAttempts', id, { evidence: { ...proof, again: { at: AT } } })
  await d.readOne(id)
  await d.readOne(id, `patch.1.${proof.patch}`)
  const sent = await d.full.use('deliver_work', { id, review })
  if (place === 'again' || place === 'unproved') return refused(sent, /read|proved/i)
  if (sent.isError) return refused(sent, /key/i)
  const work = (await claim()).work
  assert.ok(work?.action === 'deliver')
  assert.equal((work.title + work.body).replaceAll('\\', '').includes(sample), false)
})

for (const field of ['outOfScope', 'title', 'evidence', 'verdict']) test(`review after changing ${field} alone`, async t => {
  const d = await desk(t)
  await d.read()
  if (field === 'verdict') {
    const after = String(factOf(await d.review(changes))['id'])
    await d.readOne(d.id)
    await d.save('patch', 'workReviews', after, { criteria: verdicts.map(({ id, reason }) => ({ id, note: reason, verdict: 'unclear' })) })
    refused(await d.review({ after }), /read/i)
  } else {
    await d.save('patch', 'workAttempts', d.id, { [field]: field === 'evidence' ? { ...d.shown, again: { at: AT } } : 'Changed' })
    refused(await d.review(), /read/i)
  }
})

test('the delivery checks the latest title at the write', async t => {
  const { s, d, id, proof } = await finished(t)
  const review = await s.make(`/factory/attempts/${id}/review`, { after: null, decision: 'accepted', changesShown: true, criteria: [{ id: 'c1', verdict: 'met' }] })
  await d.readOne(id)
  await d.readOne(id, `patch.1.${proof.patch}`)
  d.halfway.reached = () => d.save('patch', 'workAttempts', id, { title: 'Changed' })
  refused(await d.full.use('deliver_work', { id, review }), /read/i)
  assert.deepEqual(await s.desk.claim(), [])
})
