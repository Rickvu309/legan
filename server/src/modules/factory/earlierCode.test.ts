import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HttpError, type AccountId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { oneBefore, ownedBy } from '../machines/testing/install.ts'
import { membersFor } from '../identity/testing/members.ts'
import { setStarter } from '../runs/testing/kept.ts'
import type { RunView } from '../runs/index.ts'
import { builtOnAt, builtOnNow } from './builtOn.ts'
import { buildPrompt, MAX_PROMPT_CHARS, promptIfFits, type BuildPrompt } from './prompt.ts'
import { factoryMember } from './testing/twoPeople.ts'
import { evidence, HEAD, REPO, setupBuilds } from './testing/builds.ts'

const STARTS_FROM_CODE = '0.2.220'
const ADDRESS = '100.64.0.9:47810'
const only = (specs: RunSpec[]): RunSpec => {
  assert.equal(specs.length, 1)
  return specs[0]!
}
const buildOf = (spec: RunSpec) => (spec.work?.action === 'build' ? spec.work : assert.fail())
type Bench = Awaited<ReturnType<typeof setupBuilds>>
type Desk = Bench['desk']

async function rejected() {
  const s = await setupBuilds()
  const laptop = await s.computer(s.person, 'Laptop')
  await s.press('one')
  await s.desk.report(only(await s.desk.claim()), [{ seq: 1, type: 'done', text: 'Sends one reminder.', evidence: evidence() }])
  await s.inTx(tx => s.orders.record(tx, s.person.accountId, {
    review: { id: 'review-1', order: s.id, attempt: `${s.id}:1`, n: 1, decision: 'changes_requested', findings: ['defect'], note: 'Send only one.', criteria: [{ id: 'c1', verdict: 'unmet' }], unproved: [], proposal: null, guidance: null, at: '2026-12-22T10:00:00.000Z', by: 'an' },
  }))
  const lend = () => s.desk.claim([], { proxy: { address: ADDRESS, name: null } })
  const there = (requestId: string) => s.press(requestId, { machine: laptop.machineId, account: laptop.account })
  const ask = async (spec: RunSpec, by: Desk = laptop, leaseToken = spec.leaseToken) => {
    const res = await s.request(`/api/runner/runs/${spec.id}/code`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${by.token}` }, body: JSON.stringify({ leaseToken }) })
    return { status: res.status, body: await res.json() as { grant?: string; error?: { code: string; message: string } } }
  }
  const open = async (grant: string, commit = HEAD) => {
    const res = await s.request('/api/runner/code/open', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${laptop.token}` }, body: JSON.stringify({ grant, address: '100.64.0.7', repository: REPO, commit }) })
    return res.status
  }
  await lend()
  return { ...s, laptop, there, ask, open }
}

test('a build on another computer has the commit and both instructions, and an older runner finds in it what it does today', async () => {
  const s = await rejected()
  assert.deepEqual((await s.there('two')).body.attempt.builtOn, { attempt: 1, how: 'summary', computer: 'Desk', coming: true })
  const spec = only(await s.laptop.claim())
  const { from, code } = buildOf(spec)
  assert.equal(from, null)
  assert.match(spec.prompt, /You start from the repository’s default branch, because the changes of attempt 1 can’t be reached from here\. Its code isn’t in this folder, so you make every change again\. In your report, name only what you changed in this build\./)
  assert.match(spec.prompt, /<earlier-attempt attempt="1">/)
  const { prompt = '', branch = '', ...rest } = code ?? assert.fail()
  assert.deepEqual(rest, { attempt: 1, commit: HEAD, computer: 'Desk', other: true })
  assert.match(branch, /^legan\/wo-1-attempt-1-[0-9a-f]{6}$/)
  assert.match(prompt, /This folder already holds the changes of attempt 1\./)
  assert.doesNotMatch(prompt, /<earlier-attempt/)
})

test('a build on the same computer has the summary instruction beside the usual one', async () => {
  const s = await rejected()
  assert.deepEqual((await s.press('two')).body.attempt.builtOn, { attempt: 1, how: 'commit' })
  const spec = only(await s.desk.claim())
  assert.equal(buildOf(spec).from, HEAD)
  assert.match(spec.prompt, /already holds the changes of attempt 1/)
  assert.match(buildOf(spec).code?.prompt ?? '', /Its code isn’t in this folder/)
  assert.equal(buildOf(spec).code?.other, undefined)
  const missing = await s.ask(spec, s.desk)
  assert.deepEqual([missing.status, missing.body.error?.code], [403, 'commit_missing'])
  await s.desk.report(spec, [{ seq: 1, type: 'code', how: 'summary', why: 'commit_missing' }])
  assert.deepEqual((await s.attempt(2)).builtOn, { attempt: 1, how: 'summary', computer: 'Desk', why: 'commit_missing' })
})

test('the attempt says how its build really started, and a report that can’t be read changes nothing', async () => {
  const s = await rejected()
  await s.there('two')
  const spec = only(await s.laptop.claim())
  await s.laptop.report(spec, [{ seq: 1, type: 'code', how: 'maybe' }])
  assert.equal((await s.attempt(2)).builtOn?.coming, true)
  await s.laptop.report(spec, [{ seq: 2, type: 'code', how: 'summary', why: '<b>no</b>' }])
  assert.deepEqual((await s.attempt(2)).builtOn, { attempt: 1, how: 'summary', computer: 'Desk', why: 'unknown' })
  await s.laptop.report(spec, [{ seq: 3, type: 'code', how: 'commit', from: 'computer' }])
  assert.deepEqual((await s.attempt(2)).builtOn, { attempt: 1, how: 'commit' })
})

test('a fresh start leaves the earlier code out and starts from the default branch with the report', async () => {
  const s = await rejected()
  assert.deepEqual((await s.press('two', { from: 'default_branch' })).body.attempt.builtOn, { attempt: 1, how: 'summary' })
  const spec = only(await s.desk.claim())
  const { from, code, acceptUnchanged } = buildOf(spec)
  assert.deepEqual([from, code, acceptUnchanged], [null, undefined, undefined])
  assert.match(spec.prompt, /<earlier-attempt attempt="1">/)
  assert.match(spec.prompt, /Send only one\./)
})

test('a computer with an older Legan starts from the summary, and the attempt says that at once', async () => {
  const s = await rejected()
  await s.there('two')
  only(await s.laptop.claim([], { version: oneBefore(STARTS_FROM_CODE) }))
  await s.platform.outbox.drain()
  assert.deepEqual((await s.attempt(2)).builtOn, { attempt: 1, how: 'summary', computer: 'Desk', why: 'runner_outdated_here' })
})

test('a question keeps both instructions, and the answer is in each', async () => {
  const s = await rejected()
  await s.there('two')
  const first = only(await s.laptop.claim())
  await s.laptop.report(first, [{ seq: 1, type: 'code', how: 'commit', from: 'computer' }])
  await s.laptop.asks(first, 'Which one?', {}, 2)
  assert.equal((await s.settle(s.call(s.person, 'POST', `/runs/${(await s.attempt(2)).run}/answer`, { requestId: 'a1', text: 'The first.' }))).status, 200)
  const spec = only(await s.laptop.claim())
  for (const text of [spec.prompt, buildOf(spec).code?.prompt ?? '']) assert.match(text, /The person answered:\nThe first\.$/)
  assert.deepEqual((await s.attempt(2)).builtOn, { attempt: 1, how: 'commit' })
})

test('only the computer that holds the build gets a permission, for the stored commit, and each new one ends the one before', async () => {
  const s = await rejected()
  await s.there('two')
  const spec = only(await s.laptop.claim())
  assert.deepEqual([(await s.ask(spec, s.desk)).status, (await s.ask(spec, s.laptop, 'another')).status], [404, 409])
  const first = await s.ask(spec)
  const second = await s.ask(spec)
  assert.deepEqual([first.status, second.status], [200, 200])
  assert.deepEqual(Object.keys(first.body), ['grant'])
  assert.deepEqual([await s.open(first.body.grant!), await s.open(second.body.grant!, 'c'.repeat(40)), await s.open(second.body.grant!)], [403, 403, 200])
  for (let n = 0; n < 3; n++) assert.equal((await s.ask(spec)).status, 200)
  assert.deepEqual([(await s.ask(spec)).status, (await s.ask(spec)).body.error?.code], [403, 'grant_refused'])
})

test('a permission ends with its build, and none is given for a build that was stopped or has ended', async () => {
  const s = await rejected()
  await s.there('two')
  const spec = only(await s.laptop.claim())
  const given = await s.ask(spec)
  assert.equal(given.status, 200)
  assert.equal((await s.call(s.person, 'POST', `/runs/${spec.id}/stop`, {})).status, 200)
  assert.equal(await s.open(given.body.grant!), 403)
  assert.deepEqual([(await s.ask(spec)).status, (await s.ask(spec)).body.error?.code], [403, 'grant_refused'])
  await s.laptop.report(spec, [{ seq: 1, type: 'stopped' }])
  assert.equal((await s.ask(spec)).status, 409)
})

test('a computer that is off, or of another person at that moment, gives no permission', async () => {
  const s = await rejected()
  await s.there('two')
  const spec = only(await s.laptop.claim())
  const other = await s.someone('binh@example.com')
  const was = await ownedBy(s.platform.db, s.desk.machineId, other.accountId)
  assert.equal((await s.ask(spec)).body.error?.code, 'grant_refused')
  await ownedBy(s.platform.db, s.desk.machineId, was)
  s.platform.clock.advance(50_000)
  assert.equal((await s.ask(spec)).body.error?.code, 'machine_offline')
})

test('the logs count how each build got its code', async () => {
  const s = await rejected()
  await s.there('two')
  const spec = only(await s.laptop.claim())
  await s.laptop.report(spec, [{ seq: 1, type: 'code', how: 'commit', from: 'computer' }])
  await s.laptop.report(spec, [{ seq: 2, type: 'code', how: 'summary', why: 'machine_offline' }])
  const counted = s.platform.logs.filter(line => line['event'] === 'runs.code_started')
  assert.deepEqual(counted.map(line => [line['from'], line['reason']]), [['computer', undefined], ['none', 'machine_offline']])
})

test('an older Legan that made the build itself goes on from it as before', async () => {
  const s = await rejected()
  await s.press('two')
  assert.equal(buildOf(only(await s.desk.claim([], { version: oneBefore(STARTS_FROM_CODE) }))).from, HEAD)
  await s.platform.outbox.drain()
  assert.deepEqual((await s.attempt(2)).builtOn, { attempt: 1, how: 'commit' })
})

test('a commit that a later build didn’t find is not asked for again', async () => {
  const s = await rejected()
  await s.press('two')
  await s.desk.report(only(await s.desk.claim()), [{ seq: 1, type: 'failed', error: 'Gone.', reason: 'commit_missing' }])
  await s.there('three')
  assert.equal(buildOf(only(await s.laptop.claim())).code, undefined)
  assert.deepEqual((await s.attempt(3)).builtOn, { attempt: 1, how: 'summary', computer: 'Desk', why: 'commit_missing' })
})

test('a build that lost its connection still gets the code when it comes back, but not after a stop', async () => {
  const s = await rejected()
  await s.there('two')
  const spec = only(await s.laptop.claim())
  await s.laptop.report(spec, [{ seq: 1, type: 'started' }])
  await s.lose()
  await s.desk.claim([], { proxy: { address: ADDRESS, name: null } })
  const back = await s.ask(spec)
  assert.equal(back.status, 200, JSON.stringify(back))
  await s.call(s.person, 'POST', `/runs/${spec.id}/stop`, {})
  assert.notEqual((await s.ask(spec)).status, 200)
})

test('when the report of the earlier attempt doesn’t fit, the other instruction goes without it instead of missing', () => {
  const text = 'x'.repeat(10_000)
  const criteria = [1, 2, 3].map(n => ({ id: `c${n}`, text }))
  const asked = {
    inputs: { n: 2, title: 'Send it', body: [], outOfScope: '', criteria: [], blueprint: { key: 'BP-1', n: 1, title: 'Plan', criteria: [], body: [] }, requirements: [], order: { key: 'WO-1' } },
    checks: [], feedback: [], answers: [], guidance: [], questionPrefix: 'ASK:', list: false,
    earlier: { attempt: 1, accepted: false, summary: 'Done.', criteria, verdicts: [], unpassed: [], head: null as string | null },
  } as unknown as BuildPrompt
  const texts = ['y'.repeat(MAX_PROMPT_CHARS - 20_000), 'y', 'z']
  const { earlier } = asked
  assert.match(buildPrompt({ ...asked, earlier: { ...earlier!, head: HEAD } }, texts), /already holds the changes of attempt 1/)
  assert.throws(() => buildPrompt(asked, texts))
  const other = promptIfFits(asked, texts)
  assert.match(other?.prompt ?? '', /Changes from earlier attempts are not in this folder/)
  assert.equal(other?.noReport, true)
  assert.equal(promptIfFits({ ...asked, earlier: { ...earlier!, criteria: [] } }, texts)?.noReport, false)
  const before = builtOnAt({ earlier: { attempt: 1, head: HEAD }, gone: false, computer: 'Desk', comes: true, noReport: true })
  const work = { action: 'build', code: { computer: 'Desk' } } as unknown as RunView['work']
  assert.deepEqual(builtOnNow(before, { work, codeStart: { how: 'summary', why: 'disk_full' } }), { attempt: 1, how: 'summary', computer: 'Desk', why: 'disk_full', noReport: true })
})

test('a teammate who built on their own computer gets their code on their second one', async () => {
  const s = await rejected()
  const lan = await factoryMember(s)
  await setStarter(s.platform.db, s.person.accountId, lan, { build: true, order: s.id })
  await ownedBy(s.platform.db, s.desk.machineId, lan)
  const theirs = await s.computer(s.person, 'Theirs', undefined, lan)
  const prepared = await s.parts.starts.prepare(s.person.accountId, s.id)
  await s.inTx(tx => s.parts.starts.start(tx, s.person.accountId, lan, s.id, { pick: { source: `${theirs.account}/1`, machine: theirs.machineId } }, prepared))
  await s.platform.outbox.drain()
  const given = await s.ask(only(await theirs.claim()), theirs)
  assert.equal(given.status, 200, JSON.stringify(given))
})

async function withSecondPerson() {
  const s = await rejected()
  const lan = await s.someone('lan@example.com')
  const theirs = await s.computer(s.person, 'Theirs', undefined, lan.accountId)
  const startAs = async (person: AccountId) => {
    const prepared = await s.parts.starts.prepare(s.person.accountId, s.id)
    return s.inTx(tx => s.parts.starts.start(tx, s.person.accountId, person, s.id, { pick: { source: `${theirs.account}/1`, machine: theirs.machineId } }, prepared))
  }
  const share = async () => {
    assert.equal((await s.call(s.person, 'POST', '/auth/workspace', { name: 'Studio' })).status, 201)
    const members = membersFor(s.platform.db, s.person.accountId)
    await members.allowSeveral()
    await members.join(lan.accountId, 'Member')
  }
  const giveToLan = async () => {
    await setStarter(s.platform.db, s.person.accountId, lan.accountId, { build: true, order: s.id })
    await ownedBy(s.platform.db, s.desk.machineId, lan.accountId)
    await ownedBy(s.platform.db, s.laptop.machineId, lan.accountId)
  }
  return { ...s, lan, startAs, share, giveToLan }
}

test('a second person in the workspace can’t start from the build of the first, and hears only that nothing is here', async () => {
  const s = await withSecondPerson()
  await s.share()
  await assert.rejects(s.startAs(s.lan.accountId), error => {
    assert.ok(error instanceof HttpError)
    assert.deepEqual([error.status, error.code, error.message], [404, 'not_found', 'Nothing is here.'])
    return true
  })
  assert.equal((await s.platform.db.query('select 1 from factory_attempts where account_id = $1', [s.person.accountId])).rowCount, 1)
  assert.equal((await s.there('two')).body.attempt.builtOn?.coming, true)
  assert.equal(buildOf(only(await s.laptop.claim())).code?.commit, HEAD)
})

for (const where of ['this computer', 'another computer']) test(`a waiting build that goes on from code on ${where} is not handed out once its starter may not see the work order`, async () => {
  const s = await withSecondPerson()
  const here = where === 'this computer'
  await (here ? s.press('two') : s.there('two'))
  await factoryMember(s, s.lan.accountId)
  await s.giveToLan()
  assert.equal((await s.sync(s.person, { mutationId: 'close-team', collection: 'teams', id: 'studio', op: 'patch', data: { access: 'private', members: [s.person.accountId] } }))?.status, 'applied')
  assert.deepEqual(await (here ? s.desk : s.laptop).claim(), [])
  await s.platform.outbox.drain()
  const { state, reason, error } = await s.attempt(2)
  assert.deepEqual([state, reason, error], ['stopped', 'factory_access_lost', 'The person who started this work can’t use Factory in this project any more.'])
})

test('a build that already runs gets no permission once its starter may not see the work order', async () => {
  const s = await withSecondPerson()
  await s.there('two')
  const spec = only(await s.laptop.claim())
  await factoryMember(s, s.lan.accountId)
  await s.giveToLan()
  assert.equal((await s.ask(spec)).status, 200)
  assert.equal((await s.call(s.person, 'PATCH', '/members/' + s.lan.accountId, { factory: false })).status, 200)
  const refused = await s.ask(spec)
  assert.deepEqual([refused.status, refused.body.error?.code, refused.body.error?.message], [403, 'factory_access_lost', 'The person who started this work can’t use Factory in this project any more.'])
})
