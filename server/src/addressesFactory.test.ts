import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inspectRoutes } from 'hono/dev'
import { membersFor } from './modules/identity/testing/members.ts'
import type { RunSpec } from './modules/machines/index.ts'
import { eachForItsOwn, twoAccounts, way, type At, type Person } from './testing/addresses.ts'
import { REPO, standInComputer } from './testing/standInComputer.ts'
import { textMark } from './testing/textMark.ts'

const MARKED = { requirement: 'Heronsgate', chat: 'Kittiwake', order: 'Marshwood', feedback: 'Saltmarsh' }
const OTHER = { requirement: 'Plain need', chat: 'Plain talk', order: 'Plain job', feedback: 'Plain words' }

const limitHold = new Set<string>()
const two = await twoAccounts({ limitHold })
const { platform, fresh, first, second } = two
limitHold.add(first.accountId)

const paragraph = (text: string) => [{ id: 'b1', type: 'p', text }]
const criteria = (text: string) => [{ id: 'c1', text }]
const steps = [{ id: 's1', action: 'Open the page', expected: 'The page is there' }]
const tested = { title: 'A case', preconditions: '', steps }

const evidence = (branch: string) => ({
  repository: REPO, base: 'a'.repeat(40), head: 'b'.repeat(40), branch, files: [{ path: 'src/reminder.ts', change: 'added', added: 12, removed: 0 }], patch: null, patchTruncated: false, redacted: false,
  checks: [{ name: 'Tests', command: 'npm test', status: 'passed', exitCode: 0, durationMs: 900, log: null }],
})

const isFor = (order: string) => ({ work }: RunSpec) => !!work && 'order' in work && work.order === order

async function sample(who: Person, words: typeof MARKED) {
  const { name, ids, ok, put, all, at } = who
  Object.assign(ids, { portal: `${name}-portal`, request: `${name}-request`, decision: `${name}-decision`, result: `${name}-result` })
  await put('storeValues', 'settings', { value: { features: { factory: { enabled: true } } } })
  await put('projects', at('portal'), { id: at('portal'), name: `${name} portal` })
  const desk = await standInComputer(two, who, `${name} desk`, { version: '9.0.0' })
  Object.assign(ids, { computer: desk.machineId, account: await desk.connect() })
  const atOnce = (count: number) => ok('PUT', `/machines/${at('computer')}/at-once`, { atOnce: count })
  await atOnce(4)
  const read = await ok<{ id: string }>('POST', '/factory/github-issues', { repository: REPO, query: '42' })
  ids['issueRead'] = read.id
  const issue = { repository: REPO, number: 42, url: `https://${REPO}/issues/42`, readAt: '2026-10-20T00:00:00.000Z', author: 'a', title: words.order, text: words.feedback, cut: false, comments: [], omitted: 0 }
  await desk.report(await desk.next(one => one.id === read.id), { type: 'done', text: 'Read.', issueRead: { issue } })
  const make = async (path: string, body: object): Promise<string> => {
    const made = await ok<Record<string, { id: string }>>('POST', `/factory/${path}`, { requestId: fresh(), project: at('portal'), ...body })
    const [record] = Object.values(made)
    assert.ok(record?.id, path)
    return record.id
  }
  const data = async (collection: string, id: string) => {
    const found = (await all(collection)).find(record => record.id === id)
    assert.ok(found, `${collection} ${id}`)
    return found.data
  }

  ids['requirement'] = await make('requirements', { requestId: at('request'), title: words.requirement, body: paragraph(words.requirement), criteria: criteria(words.requirement) })
  ids['blueprint'] = await make('blueprints', { title: `${words.requirement} job`, body: paragraph(words.requirement), requirements: [at('requirement')] })
  await ok('POST', `/factory/blueprints/${at('blueprint')}/approve`, { requestId: fresh(), marks: { [at('blueprint')]: textMark(await data('blueprints', at('blueprint'))), [at('requirement')]: textMark(await data('requirements', at('requirement'))) } })

  const pick = { source: `${at('account')}/1`, machine: at('computer'), model: 'haiku' }
  const orderOf = async () => {
    const id = await make('work-orders', { blueprint: at('blueprint'), title: words.order, body: paragraph(words.order), criteria: criteria(words.order), repository: REPO })
    await ok('POST', `/factory/work-orders/${id}/ready`, { requestId: fresh() })
    return id
  }
  const built = async () => {
    const order = await orderOf()
    await ok('POST', `/factory/work-orders/${order}/attempts`, { requestId: fresh(), pick, anyway: true })
    const spec = await desk.next(isFor(order))
    assert.ok(spec.work && 'branch' in spec.work && spec.work.branch)
    await desk.report(spec, { type: 'started' }, { type: 'done', text: words.chat, evidence: evidence(spec.work.branch), said: { criteria: [], decisions: [], differs: [], notRun: [], missing: [], alsoFound: [`${words.chat} finding`] } })
    return { order, attempt: `${order}:1`, branch: spec.work.branch }
  }

  const delivered = await built()
  await ok('POST', `/factory/attempts/${delivered.attempt}/review`, {
    requestId: fresh(), after: null, decision: 'accepted', changesShown: true, acceptUnproved: true, note: words.chat, criteria: [{ id: 'c1', verdict: 'met' }], lesson: `${words.chat} lesson`,
    change: { kind: 'requirement', of: at('requirement'), title: `${words.requirement} again`, body: paragraph(words.requirement), criteria: criteria(words.requirement), why: 'Clearer.' },
  })
  const { delivery } = await ok<{ delivery: { id: string } }>('POST', `/factory/attempts/${delivered.attempt}/deliver`, { requestId: fresh() })
  const pull = await desk.next(isFor(delivered.order))
  await desk.report(pull, { type: 'started' }, { type: 'done', text: 'Open.', pullRequest: { url: 'https://github.com/kestrel/client-portal/pull/7', number: 7, title: words.order, branch: delivered.branch, head: 'b'.repeat(40), state: 'open', seenAt: platform.clock.now().toISOString() } })
  const { run } = await ok<{ run: string }>('POST', `/factory/attempts/${delivered.attempt}/github`, { requestId: fresh() })
  ids['read'] = run
  await desk.report(await desk.next(isFor(delivered.order)), { type: 'done', text: 'Read.', feedback: { number: 7, head: 'b'.repeat(40), readAt: platform.clock.now().toISOString(), comments: [], checks: [{ name: words.order }] } })
  const waits = await built()
  Object.assign(ids, {
    done: delivered.attempt, delivery: delivery.id, attempt: waits.attempt, built: waits.order, order: await orderOf(), blocker: await orderOf(),
    proposal: (await all('specProposals'))[0]?.id ?? '', lesson: (await all('guidanceNotes'))[0]?.id ?? '',
  })

  ids['case'] = await make('test-cases', { title: `${words.requirement} case`, requirement: at('requirement'), criterion: 'c1', steps, proof: 'person' })
  ids['run'] = await make('test-runs', { title: `${words.requirement} run`, cases: [at('case')] })
  const { testResult } = await ok<{ testResult: { id: string } }>('POST', '/factory/test-results', { id: at('result'), run: at('run'), case: at('case'), status: 'failed', note: words.chat, tested, recordedAt: platform.clock.now().toISOString() })
  assert.equal(testResult.id, at('result'))
  ids['theme'] = await make('themes', { title: `${words.feedback} theme`, requirements: [at('requirement')] })
  ids['feedback'] = await make('feedback', { title: words.feedback, text: words.feedback, theme: at('theme') })

  await ok('POST', '/runs', { requestId: fresh(), sessionId: `${name}-chat`, message: words.chat, agent: 'claude', model: 'haiku', machineId: at('computer'), projectId: at('portal'), factory: { record: at('requirement') } })
  const chat = await desk.next(({ tools }) => !!tools)
  const suggest = async (title: string) => {
    const before = new Set((await all('factorySuggestions')).map(({ id }) => id))
    const { status, text } = await two.send('POST', { path: '/factory/tools', headers: { 'content-type': 'application/json', authorization: `Bearer ${chat.tools?.token}` }, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'suggest_record', arguments: { kind: 'requirement', title, text: words.requirement, criteria: [words.requirement], why: 'Missing.' } } } })
    assert.equal(status, 200, text)
    const made = (await all('factorySuggestions')).find(({ id }) => !before.has(id))
    assert.ok(made, text)
    return made.id
  }
  await who.ok('POST', '/sync/mutations', { mutations: [{ mutationId: fresh(), collection: 'requirements', id: at('requirement'), op: 'patch', data: { title: `${words.requirement} later` } }] })
  await ok('POST', `/factory/specs/${at('requirement')}/restore`, { requestId: fresh(), mark: textMark(await data('requirements', at('requirement'))), revision: 1 })

  const decided = await suggest(`${words.requirement} hours`)
  ids['suggestion'] = await suggest(`${words.requirement} days`)
  await desk.report(chat, { type: 'started' }, { type: 'done', text: words.chat, files: [] })
  await ok('POST', '/factory/suggestions/decide', { requestId: at('decision'), decision: 'accept', items: [{ suggestion: decided }] })
  const { decision } = (await data('factorySuggestions', decided)) as { decision?: string }
  if (decision) ids['decision'] = decision
  return { desk, orderOf, atOnce, pick }
}

const { desk, orderOf, atOnce, pick } = await sample(first, MARKED)
await sample(second, OTHER)

await atOnce(1)
const pressed = [await orderOf(), await orderOf(), await orderOf()]
await first.ok('POST', '/factory/presses', { requestId: fresh(), project: first.at('portal'), orders: pressed, pick, anyway: true })
const limited = await desk.next()
await desk.report(limited, { type: 'failed', error: 'Usage limit reached.', reason: 'plan_limit', limit: { window: 'five_hour', resetsAt: new Date(platform.clock.now().getTime() + 3_600_000).toISOString() } })
await two.runs.sweep()
first.ids['hold'] = (await first.all('workAttempts')).map(({ data }) => (data['hold'] as { id?: string } | null | undefined)?.id).find(Boolean) ?? ''

const makes = (path: string, project: string, more: object = {}) => ({ path: `/factory/${path}`, body: { requestId: fresh(), project, title: 'A new one', ...more } })
const acts = (path: string, more: object = {}) => ({ path: `/factory/${path}`, body: { requestId: fresh(), ...more } })
const result = (id: string, run: string, testCase: string) => ({ path: '/factory/test-results', body: { id, run, case: testCase, status: 'passed', note: '', tested, recordedAt: '2026-12-16T10:00:00.000Z' } })
const choose = (of: At) => ({ source: `${of('account')}/1`, machine: of('computer'), model: 'haiku' })
const change = { requestId: 'review', after: null, decision: 'changes_requested', changesShown: true, note: 'Send one only.' }

const WAYS = [
  way('GET /api/factory', () => ({ path: '/factory' })),
  way('GET /api/factory/revisions/:id/:n', at => ({ path: `/factory/revisions/${at('requirement')}/1` })),
  way('GET /api/factory/revisions/:id/:n', at => ({ path: `/factory/revisions/${at('blueprint')}/1` })),
  way('GET /api/factory/versions/:id', at => ({ path: `/factory/versions/${at('requirement')}` })),
  way('GET /api/factory/versions/:id/:n', at => ({ path: `/factory/versions/${at('requirement')}/1` })),
  way('POST /api/factory/specs/:id/restore', at => acts(`specs/${at('requirement')}/restore`, { mark: 'none', version: 1, versionMark: 'none' })),
  way('GET /api/factory/attempts/:id', at => ({ path: `/factory/attempts/${at('attempt')}` })),
  way('POST /api/factory/attempts/:id/github', at => acts(`attempts/${at('done')}/github`)),
  way('GET /api/factory/attempts/:id/github/:run', at => ({ path: `/factory/attempts/${at('done')}/github/${at('read')}` })),
  way('GET /api/factory/attempts/:id/github', at => ({ path: `/factory/attempts/${at('done')}/github` })),
  way('GET /api/factory/attempts/:id/pull-request', at => ({ path: `/factory/attempts/${at('done')}/pull-request` })),
  way('POST /api/factory/requirements', at => makes('requirements', at('portal'))),
  way('POST /api/factory/requirements', (at, own) => makes('requirements', own('portal'), { parent: at('requirement') })),
  way('POST /api/factory/requirements', (at, own) => makes('requirements', own('portal'), { requestId: at('request') })),
  way('POST /api/factory/blueprints', at => makes('blueprints', at('portal'))),
  way('POST /api/factory/blueprints', (at, own) => makes('blueprints', own('portal'), { requirements: [at('requirement')] })),
  way('POST /api/factory/blueprints/:id/approve', at => acts(`blueprints/${at('blueprint')}/approve`, { marks: {} })),
  way('POST /api/factory/github-issues', () => acts('github-issues', { repository: REPO, query: '42' })),
  way('GET /api/factory/github-issues/:run', at => ({ path: `/factory/github-issues/${at('issueRead')}` })),
  way('POST /api/factory/work-orders', at => makes('work-orders', at('portal'))),
  way('POST /api/factory/work-orders', (at, own) => makes('work-orders', own('portal'), { issueRun: at('issueRead') })),
  way('POST /api/factory/work-orders', (at, own) => makes('work-orders', own('portal'), { blueprint: at('blueprint') })),
  way('POST /api/factory/work-orders', (at, own) => makes('work-orders', own('portal'), { blockedBy: [at('blocker')] })),
  way('POST /api/factory/work-orders', (at, own) => makes('work-orders', own('portal'), { from: { attempt: at('done'), finding: 0 } })),
  way('POST /api/factory/work-orders', (at, own) => makes('work-orders', own('portal'), { target: { machine: at('computer'), account: at('account'), model: null } })),
  way('POST /api/factory/work-orders/:id/links', at => acts(`work-orders/${at('order')}/links`, { blockedBy: [] })),
  way('POST /api/factory/work-orders/:id/links', (at, own) => acts(`work-orders/${own('order')}/links`, { blockedBy: [at('blocker')] })),
  way('POST /api/factory/work-orders/:id/links', (at, own) => acts(`work-orders/${own('order')}/links`, { parent: at('blocker') })),
  way('POST /api/factory/work-orders/:id/pins', at => acts(`work-orders/${at('order')}/pins`, { revision: 1 })),
  way('POST /api/factory/work-orders/:id/pins', (at, own) => acts(`work-orders/${own('order')}/pins`, { blueprint: at('blueprint'), revision: 1 })),
  way('POST /api/factory/test-cases', at => makes('test-cases', at('portal'))),
  way('POST /api/factory/test-cases', (at, own) => makes('test-cases', own('portal'), { requirement: at('requirement') })),
  way('POST /api/factory/test-runs', at => makes('test-runs', at('portal'), { cases: [] })),
  way('POST /api/factory/test-runs', (at, own) => makes('test-runs', own('portal'), { cases: [at('case')] })),
  way('POST /api/factory/test-runs', (at, own) => makes('test-runs', own('portal'), { cases: [], attempt: at('attempt'), workOrder: at('built') })),
  way('POST /api/factory/test-runs', (at, own) => makes('test-runs', own('portal'), { cases: [], workOrder: at('built') })),
  way('POST /api/factory/test-runs/:id/agent', at => acts(`test-runs/${at('run')}/agent`, { act: 'start' })),
  way('POST /api/factory/test-runs/:id/agent', at => acts(`test-runs/${at('run')}/agent`, { act: 'stop' })),
  way('POST /api/factory/test-results', at => result(fresh(), at('run'), at('case'))),
  way('POST /api/factory/test-results', (at, own) => result(fresh(), own('run'), at('case'))),
  way('POST /api/factory/test-results', (at, own) => result(at('result'), own('run'), own('case'))),
  way('POST /api/factory/test-results/:id/fix', at => acts(`test-results/${at('result')}/fix`)),
  way('POST /api/factory/test-results/:id/fix', (at, own) => acts(`test-results/${own('result')}/fix`, { workOrder: at('blocker') })),
  way('POST /api/factory/feedback', at => makes('feedback', at('portal'))),
  way('POST /api/factory/feedback', (at, own) => makes('feedback', own('portal'), { theme: at('theme') })),
  way('POST /api/factory/feedback/many', at => makes('feedback/many', at('portal'), { items: [{ title: 'One' }] })),
  way('POST /api/factory/feedback/many', (at, own) => makes('feedback/many', own('portal'), { theme: at('theme'), items: [{ title: 'One' }] })),
  way('POST /api/factory/themes', at => makes('themes', at('portal'))),
  way('POST /api/factory/themes', (at, own) => makes('themes', own('portal'), { requirements: [at('requirement')] })),
  way('POST /api/factory/themes', (at, own) => makes('themes', own('portal'), { workOrders: [at('order')] })),
  way('POST /api/factory/themes', (at, own) => makes('themes', own('portal'), { feedback: [at('feedback')] })),
  way('POST /api/factory/feedback/work', at => makes('feedback/work', at('portal'), { from: { kind: 'feedback', id: at('feedback') }, make: 'requirement' })),
  way('POST /api/factory/feedback/work', (at, own) => makes('feedback/work', own('portal'), { from: { kind: 'feedback', id: at('feedback') }, make: 'requirement' })),
  way('POST /api/factory/feedback/work', (at, own) => makes('feedback/work', own('portal'), { from: { kind: 'theme', id: at('theme') }, make: 'workOrder' })),
  way('POST /api/factory/attempts/:id/checks', at => acts(`attempts/${at('attempt')}/checks`)),
  way('POST /api/factory/attempts/:id/move', at => acts(`attempts/${at('attempt')}/move`, { pick: choose(at) })),
  way('POST /api/factory/attempts/:id/move', (at, own) => acts(`attempts/${own('attempt')}/move`, { pick: choose(at) })),
  way('POST /api/factory/attempts/:id/move/fresh', at => acts(`attempts/${at('attempt')}/move/fresh`)),
  way('POST /api/factory/attempts/:id/review', at => ({ path: `/factory/attempts/${at('attempt')}/review`, body: { ...change, requestId: fresh() } })),
  way('POST /api/factory/attempts/:id/deliver', at => acts(`attempts/${at('done')}/deliver`)),
  way('POST /api/factory/deliveries/:id/look', at => acts(`deliveries/${at('delivery')}/look`)),
  way('POST /api/factory/deliveries/:id/refresh', at => acts(`deliveries/${at('delivery')}/refresh`)),
  way('POST /api/factory/proposals/:id/accept', at => acts(`proposals/${at('proposal')}/accept`, { mark: 'none' })),
  way('POST /api/factory/proposals/:id/dismiss', at => acts(`proposals/${at('proposal')}/dismiss`)),
  way('POST /api/factory/guidance/:id/keep', at => acts(`guidance/${at('lesson')}/keep`)),
  way('POST /api/factory/guidance/:id/dismiss', at => acts(`guidance/${at('lesson')}/dismiss`)),
  way('POST /api/factory/checks', at => acts('checks', { machine: at('computer'), repository: REPO })),
  way('POST /api/factory/suggestions/decide', at => acts('suggestions/decide', { decision: 'accept', items: [{ suggestion: at('suggestion') }] })),
  way('POST /api/factory/suggestions/undo', at => acts('suggestions/undo', { decision: at('decision') })),
  way('POST /api/factory/holds/:id/go-on', at => acts(`holds/${at('hold')}/go-on`)),
  way('POST /api/factory/presses', (at, own) => acts('presses', { project: at('portal'), orders: [at('order')], pick: choose(own), anyway: true })),
  way('POST /api/factory/presses', (at, own) => acts('presses', { project: own('portal'), orders: [at('order')], pick: choose(own), anyway: true })),
  way('POST /api/factory/work-orders/:id/leave-line', at => acts(`work-orders/${at('order')}/leave-line`)),
  way('POST /api/factory/work-orders/:id/draft', at => acts(`work-orders/${at('blocker')}/draft`)),
  way('POST /api/factory/work-orders/:id/ready', at => acts(`work-orders/${at('blocker')}/ready`)),
  way('POST /api/factory/work-orders/:id/attempts', at => acts(`work-orders/${at('blocker')}/attempts`, { pick: choose(at), anyway: true })),
  way('POST /api/factory/work-orders/:id/attempts', (at, own) => acts(`work-orders/${own('order')}/attempts`, { pick: choose(at), anyway: true })),
  way('POST /api/factory/work-orders/:id/cancel', at => acts(`work-orders/${at('order')}/cancel`)),
  way('POST /api/factory/work-orders/:id/reopen', at => acts(`work-orders/${at('order')}/reopen`)),
  way('POST /api/factory/projects/:id/stop-all', at => acts(`projects/${at('portal')}/stop-all`)),
]

test('each factory address answers for its own account', () => eachForItsOwn(two, 'factory', WAYS, { words: Object.values(MARKED) }))


test('each Factory address follows the project and the reader', async () => {
  const routes = inspectRoutes(two.app).filter(({ path, isMiddleware }) => !isMiddleware && /^\/api\/factory(?:\/|$)/.test(path))
  const tools = way('ALL /api/factory/tools', () => ({
    path: '/factory/tools',
    body: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
  }))
  const represented = new Map([...WAYS, tools].toReversed().map(entry => [entry.route, entry]))
  assert.deepEqual([...represented.keys()].toSorted(), [...new Set(routes.map(({ method, path }) => `${method} ${path}`))].toSorted())

  const workspace = first.accountId
  platform.config.invitesOpenFor = new Set([workspace])
  platform.config.factoryMembersFor = new Set([workspace])
  await first.ok('POST', '/auth/workspace', { name: 'Kestrel', slug: 'kestrel' })
  const people = membersFor(platform.db, workspace)
  await people.allowSeveral()
  const inside = await two.person('inside')
  const outside = await two.person('outside')
  const off = await two.person('off')
  for (const who of [inside, outside, off]) {
    await people.join(who.accountId, 'Member')
    Object.assign(who.headers, { 'x-legan-workspace': workspace })
  }
  for (const who of [inside, outside]) {
    await first.ok('PATCH', '/members/' + who.accountId, { factory: true })
  }
  await first.put('teams', 'portal-team', { name: 'Portal', access: 'private', members: [workspace, inside.accountId, off.accountId] })
  await first.patch('projects', first.at('portal'), { team: 'portal-team' })

  const speaksForItself = new Set([
    'POST /api/factory/checks',
    'POST /api/factory/attempts/:id/move',
    'POST /api/factory/attempts/:id/move/fresh',
    'POST /api/factory/suggestions/undo',
  ])
  const concealed = { error: { code: 'not_found', message: 'Nothing is here.' } }
  const order = ['GET /api/factory/revisions/:id/:n', 'GET /api/factory/versions/:id', 'GET /api/factory/versions/:id/:n']
  const table = [...represented.values()].toSorted((a, b) => Number(order.includes(b.route)) - Number(order.includes(a.route)))
  for (const { route, ask } of table) {
    const method = route.startsWith('ALL ') ? 'POST' : route.split(' ')[0]!
    const request = ask(first.at, first.at)
    const ownerAnswer = await first.ask(method, request)
    const permitted = await inside.ask(method, request)
    if (route === 'GET /api/factory') {
      assert.equal(JSON.parse(permitted.text).mayUse, true)
      assert.equal(JSON.parse((await outside.ask(method, request)).text).mayUse, true)
      assert.equal(JSON.parse((await off.ask(method, request)).text).mayUse, false)
      assert.equal((await second.ask(method, { ...request, headers: { 'x-legan-workspace': workspace } })).status, 404)
      continue
    }
    if (route === tools.route) {
      for (const who of [inside, outside, off, second]) {
        assert.equal((await who.ask(method, request)).status, ownerAnswer.status)
      }
      continue
    }
    if (route === 'POST /api/factory/github-issues' || route === 'GET /api/factory/github-issues/:run') {
      assert.equal(ownerAnswer.status, 200, ownerAnswer.text)
      for (const who of [inside, outside]) {
        const denied = await who.ask(method, request)
        assert.equal(denied.status, method === 'GET' ? 404 : 422)
        assert.equal(JSON.parse(denied.text).error.code, method === 'GET' ? 'unknown_read' : 'repo_missing')
      }
      assert.deepEqual(JSON.parse((await off.ask(method, request)).text), concealed)
      assert.equal((await second.ask(method, { ...request, headers: { 'x-legan-workspace': workspace } })).status, 404)
      continue
    }
    for (const who of route === 'POST /api/factory/checks' ? [off] : [outside, off]) {
      const denied = await who.ask(method, request)
      assert.equal(denied.status, 404, `${route}: ${who.name}: ${denied.text}`)
      assert.deepEqual(JSON.parse(denied.text), concealed, `${route}: ${who.name}`)
    }
    if (route === 'POST /api/factory/checks') {
      const outsideAnswer = await outside.ask(method, request)
      const missing = await outside.ask(method, { ...request, body: { requestId: fresh(), machine: 'missing', repository: REPO } })
      assert.deepEqual([outsideAnswer.status, outsideAnswer.text], [missing.status, missing.text])
    }
    const stranger = await second.ask(method, { ...request, headers: { 'x-legan-workspace': workspace } })
    assert.equal(stranger.status, 404, route)
    assert.ok(permitted.status < 500, `${route}: ${permitted.text}`)
    if (ownerAnswer.status < 300 && !speaksForItself.has(route)) {
      assert.notEqual(permitted.status, 404, `${route}: ${permitted.text}`)
      if (method === 'GET') assert.equal(permitted.status, ownerAnswer.status, `${route}: ${permitted.text}`)
    }
    if (route === 'POST /api/factory/requirements') {
      assert.equal(permitted.status, 200, permitted.text)
      assert.notEqual(JSON.parse(permitted.text).requirement.id, JSON.parse(ownerAnswer.text).requirement.id)
      assert.deepEqual(JSON.parse((await inside.ask(method, request)).text), JSON.parse(permitted.text))
    }
  }

  const project = 'release-plan'
  await first.put('projects', project, { name: 'Release plan', team: 'portal-team' })
  const memberDesk = await standInComputer(two, inside, 'Member desk')
  const account = await memberDesk.connect()
  const memberPick = { source: `${account}/1`, machine: memberDesk.machineId, model: 'haiku' }
  const body = { project, title: 'Release notices', body: paragraph('Explain the release.'), criteria: criteria('It is clear when the release happens.') }

  const outsideProject = 'outside-release'
  await first.put('teams', 'outside-team', { name: 'Outside team', access: 'open', members: [workspace] })
  await first.put('projects', outsideProject, { name: 'Outside release', team: 'outside-team' })
  for (const parent of [first.at('requirement'), 'missing-requirement']) {
    const denied = await outside.ask('POST', makes('requirements', outsideProject, { parent }))
    assert.equal(denied.status, 404, denied.text)
    assert.deepEqual(JSON.parse(denied.text), concealed)
  }

  const make = async (path: string, fields: object) => {
    const request = { path: '/factory/' + path, body: { ...fields, requestId: fresh() } }
    const refused = await outside.ask('POST', request)
    assert.equal(refused.status, 404, refused.text)
    assert.deepEqual(JSON.parse(refused.text), concealed)
    return inside.ok<Record<string, { id: string; run?: string }>>('POST', request.path, request.body)
  }

  const { requirement } = await make('requirements', body)
  assert.ok(requirement)
  const { blueprint } = await make('blueprints', { ...body, requirements: [requirement.id] })
  assert.ok(blueprint)
  const textOf = async (collection: string, id: string) => {
    const row = (await inside.all(collection)).find(record => record.id === id)
    assert.ok(row)
    return row.data
  }
  await make(`blueprints/${blueprint.id}/approve`, {
    marks: { [blueprint.id]: textMark(await textOf('blueprints', blueprint.id)), [requirement.id]: textMark(await textOf('requirements', requirement.id)) },
  })
  await inside.patch('requirements', requirement.id, { title: 'Release timing' })
  await inside.put('factoryPhases', 'phase-release', { project, name: 'Release' })
  await inside.put('factoryComments', 'comment-release', { project, on: { kind: 'requirement', id: requirement.id }, messages: [{ id: 'message', by: inside.accountId, text: 'Looks good.' }] })

  const { workOrder } = await make('work-orders', { ...body, blueprint: blueprint.id, repository: REPO })
  assert.ok(workOrder)
  await make(`work-orders/${workOrder.id}/ready`, {})
  const { attempt } = await make(`work-orders/${workOrder.id}/attempts`, { pick: memberPick, anyway: true })
  assert.ok(attempt?.run)
  const build = await memberDesk.next(isFor(workOrder.id))
  assert.equal(build.id, attempt.run)
  assert.ok(build.work && 'branch' in build.work && build.work.branch)
  await memberDesk.report(build, { type: 'started' }, { type: 'done', text: 'The release is ready.', evidence: evidence(build.work.branch) })
  const built = await inside.ok<{ attempt: { state: string } }>('GET', '/factory/attempts/' + attempt.id)
  assert.equal(built.attempt.state, 'done')
  assert.equal((await outside.ask('GET', { path: '/factory/attempts/' + attempt.id })).status, 404)
  assert.ok(!(await outside.all('requirements')).some(({ id }) => id === requirement.id))
  const needs = await outside.ok<{ needs: { project: string | null }[] }>('GET', '/needs')
  assert.ok(needs.needs.every(need => need.project !== project))

  const check = await inside.ok<{ tried: { id: string; run: string } }>('POST', '/factory/checks', { machine: memberDesk.machineId, repository: REPO, requestId: fresh() })
  assert.ok((await inside.all('checkTries')).some(({ id }) => id === check.tried.id))
  assert.ok(!(await first.all('checkTries')).some(({ id }) => id === check.tried.id))
  await inside.ok('POST', '/runs/' + check.tried.run + '/stop', {})

  const { workOrder: failingOrder } = await make('work-orders', { ...body, blueprint: blueprint.id, repository: REPO })
  assert.ok(failingOrder)
  await make(`work-orders/${failingOrder.id}/ready`, {})
  const { attempt: failing } = await make(`work-orders/${failingOrder.id}/attempts`, { pick: memberPick, anyway: true })
  assert.ok(failing)
  await memberDesk.report(await memberDesk.next(isFor(failingOrder.id)), { type: 'failed', error: 'The test error is private.' })
  await first.put('teams', 'release-team', { name: 'Release team', access: 'open', members: [workspace] })
  await first.patch('projects', project, { team: 'release-team' })
  const audiences: readonly [Person, string | null][] = [[first, 'The test error is private.'], [inside, 'The test error is private.'], [outside, null]]
  const attemptPath: string = '/factory/attempts/' + failing.id
  for (const [reader, error] of audiences) {
    assert.equal((await reader.ok<{ attempt: { error: string | null } }>('GET', attemptPath)).attempt.error, error)
    const rows: Awaited<ReturnType<Person['all']>> = await reader.all('workAttempts')
    assert.deepEqual(rows.filter(({ id }) => id === failing.id).map(row => row.data['error']), [error])
  }
  await first.patch('projects', project, { team: 'portal-team' })

  const separate = 'separate-release'
  await first.put('projects', separate, { name: 'Separate release', team: 'release-team' })
  const { theme } = await make('themes', { title: 'Release questions', project })
  assert.ok(theme)
  await make('feedback', { title: 'When?', text: 'A question from the release.', project, theme: theme.id })
  const { feedback: unrelated } = await inside.ok<{ feedback: { id: string } }>('POST', '/factory/feedback', { project: separate, title: 'Another release', text: 'A question from a separate project.', requestId: fresh() })
  await inside.patch('feedback', unrelated.id, { theme: theme.id })
  const { requirement: copied } = await make('feedback/work', { title: 'Answer the questions', project, from: { kind: 'theme', id: theme.id }, make: 'requirement' })
  assert.ok(copied)
  const copiedText = JSON.stringify(await textOf('requirements', copied.id))
  assert.match(copiedText, /A question from the release/)
  assert.doesNotMatch(copiedText, /A question from a separate project/)

  const search = two.runs.search
  search.openFor(new Set([workspace]))
  const sent = { sessionId: 'member-release-chat', requestId: fresh(), message: 'Plover schedules releases', projectId: project, machineId: memberDesk.machineId, agent: 'claude', model: 'haiku', factory: { record: requirement.id } }
  const { run: chat } = await inside.ok<{ run: { id: string } }>('POST', '/runs', sent)
  const job = await memberDesk.next(({ tools: found }) => !!found)
  assert.equal(job.id, chat.id)
  assert.ok(job.tools?.token)
  const token = { 'content-type': 'application/json', authorization: `Bearer ${job.tools.token}` }
  const rpc = (name: string, args: object) => two.send('POST', { path: '/factory/tools', headers: token, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } })
  assert.equal((await rpc('suggest_record', { kind: 'requirement', title: 'Publish a schedule', text: 'Choose a day.', criteria: ['Everyone knows the day.'], why: 'Plan it.' })).status, 200)
  const suggestion = (await inside.all('factorySuggestions')).find(({ data }) => data['session'] === sent.sessionId)
  assert.ok(suggestion)
  const decision = { requestId: fresh(), decision: 'reject', items: [{ suggestion: suggestion.id }] }
  const decided = (who: Person) => who.ok<{ results: { decision: string }[] }>('POST', '/factory/suggestions/decide', decision)
  const original = (await decided(first)).results[0]!.decision
  const next = (await decided(inside)).results[0]!.decision
  assert.notEqual(next, original)
  const undo = { path: '/factory/suggestions/undo', body: { requestId: fresh(), decision: original } }
  assert.equal((await inside.ask('POST', undo)).status, 404)
  assert.equal((await first.ask('POST', undo)).status, 200)
  assert.equal((await decided(inside)).results[0]!.decision, next)

  const reader = { workspace, person: inside.accountId }
  assert.ok((await search.look(reader, 'Plover schedules', null, 10)).some(hit => hit.sessionId === sent.sessionId))
  const { workOrder: runningOrder } = await make('work-orders', { ...body, blueprint: blueprint.id, repository: REPO })
  assert.ok(runningOrder)
  await make(`work-orders/${runningOrder.id}/ready`, {})
  const { attempt: running } = await make(`work-orders/${runningOrder.id}/attempts`, { pick: memberPick, anyway: true })
  assert.ok(running?.run)
  const active = await memberDesk.next(isFor(runningOrder.id))
  await memberDesk.report(active, { type: 'started' })
  await first.ok('PATCH', '/members/' + inside.accountId, { factory: false })
  await platform.outbox.drain()
  const ended = (await first.all('workAttempts')).find(({ id }) => id === running.id)
  assert.equal(ended?.data['state'], 'stopped')
  assert.match(String(ended?.data['error']), /can’t use Factory in this project any more/)
  assert.equal((await first.all('workAttempts')).find(({ id }) => id === attempt.id)?.data['state'], 'done')
  for (const path of ['/runs/' + chat.id, '/runs/' + chat.id + '/events', '/factory/attempts/' + attempt.id]) {
    const refused = await inside.ask('GET', { path })
    assert.equal(refused.status, 404, path)
    assert.deepEqual(JSON.parse(refused.text), concealed)
  }
  assert.deepEqual(await search.look(reader, 'Plover schedules', null, 10), [])
  assert.equal((await rpc('read_record', { key: 'REQ-1' })).status, 404)
  const continued = await inside.ask('POST', { path: '/runs', body: { ...sent, requestId: fresh(), factory: undefined } })
  assert.equal(continued.status, 404, continued.text)

})
