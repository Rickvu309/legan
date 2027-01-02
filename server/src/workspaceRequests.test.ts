import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inspectRoutes } from 'hono/dev'
import { modules } from './modules.ts'
import { identity, testSignIn } from './modules/identity/index.ts'
import { membersFor } from './modules/identity/testing/members.ts'
import { workspace } from './modules/workspace/index.ts'
import { testApp } from './platform/testing/index.ts'
import { assertSameAddresses, LINES } from './testing/addresses.ts'

test('an older page can read, write and stream until its person joins another workspace', async t => {
  const { app, platform } = await testApp([identity, workspace])
  t.after(() => platform.close())
  const { accountId, headers } = await testSignIn(app, platform)
  const other = await testSignIn(app, platform)
  for (const [name, who] of [['Orchard', headers], ['Studio', other.headers]] as const) {
    const made = await app.request('/api/auth/workspace', { method: 'POST', headers: who, body: JSON.stringify({ name }) })
    assert.equal(made.status, 201)
  }
  const ask = async (id: string) => {
    const mutation = { mutationId: id, collection: 'projects', id, op: 'put', data: { name: id } }
    const write = await app.request('/api/sync/mutations', { method: 'POST', headers, body: JSON.stringify({ mutations: [mutation] }) })
    const read = await app.request('/api/sync/snapshot', { headers })
    const stream = await app.request('/api/sync/stream?after=0', { headers })
    if (stream.ok) await stream.body?.cancel()
    return Promise.all([write, read, stream].map(async response => {
      if (!response.ok) return [response.status, (await response.json() as { error: { code: string } }).error.code]
      if (response === write) assert.equal((await response.json() as { results: { status: string }[] }).results[0]?.status, 'applied')
      if (response === read) assert.ok((await response.text()).includes(id))
      return response.status
    }))
  }
  assert.deepEqual(await ask('first-project'), [200, 200, 200])
  const members = membersFor(platform.db, other.accountId)
  await members.allowSeveral()
  await members.join(accountId, 'Member')
  assert.deepEqual(await ask('second-project'), Array.from({ length: 3 }, () => [409, 'workspace_needed']))
})

const personal = [
  'POST /api/machines/pairing',
  'GET /api/machines',
  'GET /api/machines/targets',
  'GET /api/machines/left',
  'DELETE /api/machines/:id',
  'PUT /api/machines/:id/paused',
  'PUT /api/machines/:id/audience',
  'POST /api/machines/:id/audience/answer',
  'POST /api/machines/:id/same',
  'POST /api/machines/:id/look',
  'PUT /api/machines/:id/at-once',
  'POST /api/machines/:id/accounts',
  'DELETE /api/machines/:id/accounts/:accountId',
  'GET /api/machines/:id/addresses',
  'POST /api/machines/:id/sources/:sourceId/check',
  'PUT /api/machines/:id/sources/:sourceId',
  'POST /api/machines/:id/connections/:holderId/check',
  'GET /api/machines/:id/others',
  'PUT /api/machines/:id/hub',
  'DELETE /api/machines/:id/hub',
  'DELETE /api/machines/:id/hub/guests/:guest',
  'PUT /api/machines/:id/hub/guests/:guest/limit',
  'GET /api/machines/:id/hub/usage',
  'GET /api/machines/:id/hub/used',
  'GET /api/machines/:id/hub/former',
  'DELETE /api/machines/:id/hub/former/:guest/name',
  'GET /api/machines/:id/hub/hours',
  'GET /api/machines/:id/on-times',
  'GET /api/machines/:id/hub/requests',
  'POST /api/machines/:id/hub/requests',
  'DELETE /api/machines/:id/hub/requests/:request',
  'PUT /api/machines/:id/hub/costs',
  'GET /api/machines/:id/hub/accounts',
  'GET /api/machines/:id/tailscale',
  'POST /api/machines/:id/tailscale/sign-in',
  'POST /api/machines/:id/tailscale/link',
  'GET /api/machines/:id/stays-on',
  'GET /api/machines/:id/hub/plan',
  'PUT /api/hub-plan',
  'POST /api/hub-plan/:id/again',
  'POST /api/hub-plan/:id/now',
  'DELETE /api/hub-plan/:id',
  'GET /api/auth/workspaces',
  'GET /api/auth/invitations',
  'POST /api/auth/invitations/:id',
  'GET /api/auth/sessions',
  'DELETE /api/auth/sessions',
  'DELETE /api/auth/sessions/:id',
  'POST /api/auth/confirm',
  'POST /api/auth/confirm/verify',
  'POST /api/auth/workspace',
  'GET /api/bot/history',
  'GET /api/bot/days/:day',
  'DELETE /api/bot/days/:day',
  'DELETE /api/bot/entries/:id',
  'DELETE /api/bot/entries',
  'POST /api/bot/search',
  'GET /api/bot/export',
  'GET /api/bot/facts',
  'PUT /api/bot/facts/pause',
  'POST /api/bot/facts/:id/correct',
  'DELETE /api/bot/facts/:id',
  'GET /api/bot/notices',
  'PATCH /api/bot/notices',
  'POST /api/bot/notices/:entryId/less',
]

const notConverted = [
  'POST /api/factory/requirements',
  'POST /api/factory/blueprints',
  'POST /api/factory/blueprints/:id/approve',
  'GET /api/factory/revisions/:id/:n',
  'GET /api/factory/versions/:id',
  'GET /api/factory/versions/:id/:n',
  'POST /api/factory/specs/:id/restore',
  'POST /api/factory/github-issues',
  'GET /api/factory/github-issues/:run',
  'POST /api/factory/work-orders',
  'POST /api/factory/work-orders/:id/links',
  'POST /api/factory/work-orders/:id/pins',
  'POST /api/factory/work-orders/:id/ready',
  'POST /api/factory/work-orders/:id/draft',
  'POST /api/factory/work-orders/:id/cancel',
  'POST /api/factory/work-orders/:id/reopen',
  'POST /api/factory/work-orders/:id/attempts',
  'POST /api/factory/work-orders/:id/leave-line',
  'POST /api/factory/test-cases',
  'POST /api/factory/test-runs',
  'POST /api/factory/test-runs/:id/agent',
  'POST /api/factory/test-results',
  'POST /api/factory/test-results/:id/fix',
  'POST /api/factory/feedback',
  'POST /api/factory/feedback/many',
  'POST /api/factory/themes',
  'POST /api/factory/feedback/work',
  'GET /api/factory/attempts/:id',
  'POST /api/factory/attempts/:id/checks',
  'POST /api/factory/attempts/:id/review',
  'POST /api/factory/attempts/:id/github',
  'GET /api/factory/attempts/:id/github/:run',
  'GET /api/factory/attempts/:id/github',
  'GET /api/factory/attempts/:id/pull-request',
  'POST /api/factory/attempts/:id/deliver',
  'POST /api/factory/attempts/:id/move',
  'POST /api/factory/attempts/:id/move/fresh',
  'POST /api/factory/deliveries/:id/refresh',
  'POST /api/factory/proposals/:id/accept',
  'POST /api/factory/proposals/:id/dismiss',
  'POST /api/factory/guidance/:id/keep',
  'POST /api/factory/guidance/:id/dismiss',
  'POST /api/factory/checks',
  'POST /api/factory/presses',
  'POST /api/factory/projects/:id/stop-all',
  'POST /api/factory/holds/:id/go-on',
  'POST /api/factory/suggestions/decide',
  'POST /api/factory/suggestions/undo',
  'GET /api/needs',
  'GET /api/bot/stream',
  'GET /api/bot/state',
  'GET /api/bot/entries/:entry/files/:id',
  'GET /api/bot/entries/:entry/files/:id/text',
  'POST /api/bot/entries/:id/undo',
  'POST /api/bot/turns/:id/stop',
  'POST /api/bot/notices/:entryId/again',
  'GET /api/channels',
  'POST /api/channels/app/messages',
  'POST /api/channels/email/senders',
  'DELETE /api/channels/email/senders/:address',
  'GET /api/channels/email/held',
  'POST /api/channels/email/held/:id/allow',
  'POST /api/channels/telegram/bot',
  'DELETE /api/channels/telegram/bot',
  'GET /api/channels/telegram/bot/points',
]

const nameItInTheBody = [
  'POST /api/grants/open',
  'POST /api/grants/answer',
]

const requireReader = [
  'GET /api/grants',
  'GET /api/grants/connections',
  'GET /api/grants/connections/:id/actions',
  'POST /api/grants/connections/:id/undo',
  'PATCH /api/grants/connections/:id',
  'DELETE /api/grants/connections/:id',
  'GET /api/factory',
  'POST /api/needs/page-error',
  'POST /api/documents/:id/web',
  'GET /api/runs/:id',
  'GET /api/runs/:id/events',
  'GET /api/decks/runs/:id',
  'GET /api/documents/:id/export',
  'GET /api/runs/tokens',
  'GET /api/runs/order/accounts',
  'GET /api/auth/session',
  'PATCH /api/auth/workspace',
  'GET /api/members/invitations',
  'POST /api/members/invitations',
  'DELETE /api/members/invitations/:id',
  'PATCH /api/members/:person',
  'DELETE /api/members/:person',
  'GET /api/sync/snapshot',
  'GET /api/sync/project-history',
  'GET /api/sync/stream',
  'POST /api/sync/mutations',
  'POST /api/issues/:id/web',
  'POST /api/files',
  'GET /api/files/:id',
  'GET /api/files/:id/text',
  'POST /api/runs',
  'POST /api/runs/resolve',
  'POST /api/runs/chats/:id/web',
  'GET /api/runs/waiting/:id',
  'POST /api/runs/waiting/:id/send',
  'POST /api/runs/waiting/:id/now',
  'POST /api/runs/waiting/:id/remove',
  'POST /api/runs/:id/stop',
  'POST /api/runs/:id/answer',
  'POST /api/runs/:id/rerun',
  'POST /api/runs/:id/move',
  'POST /api/runs/:id/move/cancel',
  'POST /api/documents/:id/save',
  'GET /api/documents/:id/versions',
  'GET /api/documents/:id/versions/:n',
  'GET /api/documents/:id/versions/:n/files/:file',
  'GET /api/documents/:id/versions/:n/slides',
  'POST /api/documents/:id/versions/:n/restore',
  'POST /api/documents/:id/versions/:n/proposals/:proposal',
  'GET /api/documents/:id/slides',
  'POST /api/documents/:id/slides/edit',
  'POST /api/documents/:id/ask',
  'GET /api/subagents/chats/:id',
  'POST /api/subagents/chats/:id/stop',
  'POST /api/subagents/chats/:id/stop-all',
  'POST /api/subagents/chats/:id/wishes/:wish/yes',
  'POST /api/subagents/chats/:id/wishes/:wish/no',
  'POST /api/subagents/chats/:id/move-suggestions/:suggestion/dismiss',
  'GET /api/subagents/chats/:id/talks',
  'POST /api/subagents/chats/:id/talks/:talk/stop',
  'GET /api/subagents/talks/:talk',
]

test('every signed-in address names the person or the workspace reader, or takes the workspace from its body', async t => {
  const { app, platform } = await testApp(modules)
  t.after(() => platform.close())
  const signedIn = LINES.filter(line => line.who === 'signed-in').map(line => line.route)
  assert.deepEqual([...personal, ...notConverted, ...nameItInTheBody, ...requireReader].toSorted(), signedIn.toSorted())
  assertSameAddresses(app)
})

test('addresses without workspace checks refuse another workspace before doing the work', async t => {
  const { app, platform } = await testApp(modules)
  t.after(() => platform.close())
  const { headers, accountId } = await testSignIn(app, platform)
  const other = await testSignIn(app, platform)
  const made = await app.request('/api/auth/workspace', { method: 'POST', headers: other.headers, body: JSON.stringify({ name: 'Studio' }) })
  assert.equal(made.status, 201)
  const members = membersFor(platform.db, other.accountId)
  await members.allowSeveral()
  await members.join(accountId, 'Member')
  const named = { ...headers, 'x-legan-workspace': other.accountId }
  const personalList = await app.request('/api/auth/workspaces', { headers: named })
  assert.equal(personalList.status, 200)
  assert.equal((await app.request('/api/machines', { headers: named })).status, 200)
  const none = await app.request('/api/sync/snapshot?workspace=unknown', { headers })
  assert.equal(none.status, 404)
  const refused = await none.text()
  const different: string[] = []
  for (const address of notConverted) {
    const [method, path] = address.split(' ')
    assert.ok(method && path)
    const url = path.replace(/:\w+/g, 'unknown')
    const controller = new AbortController()
    const response = await app.request(url + '?workspace=' + other.accountId, {
      method, headers, signal: controller.signal, ...(method !== 'GET' && { body: '{}' }),
    })
    if (response.status !== 404 || await response.text() !== refused) different.push(address)
    controller.abort()
  }
  assert.deepEqual(different, [])
  const needs = (id: string) => app.request('/api/needs', { headers: { ...headers, 'x-legan-workspace': id } })
  assert.equal((await needs(accountId)).status, 200)
  assert.equal((await needs(other.accountId)).status, 404)
})

test('every Factory action requires workspace access and Factory membership', async t => {
  const { app, platform } = await testApp(modules)
  t.after(() => platform.close())
  const owner = await testSignIn(app, platform)
  const member = await testSignIn(app, platform)
  const stranger = await testSignIn(app, platform)
  const made = await app.request('/api/auth/workspace', { method: 'POST', headers: owner.headers, body: JSON.stringify({ name: 'Studio' }) })
  assert.equal(made.status, 201)
  const members = membersFor(platform.db, owner.accountId)
  await members.allowSeveral()
  await members.join(member.accountId, 'Member')
  const named = (who: typeof member) => ({ ...who.headers, 'x-legan-workspace': owner.accountId })
  const transactions = t.mock.method(platform.db, 'tx')
  const routes = inspectRoutes(app).filter(({ path, isMiddleware }) => !isMiddleware && /^\/api\/factory(?:\/|$)/.test(path))
  assert.ok(routes.length > 1)
  for (const { method, path } of routes) {
    const url = path.replace(/:\w+/g, 'unknown')
    const isStatus = method === 'GET' && path === '/api/factory'
    const isTools = method === 'ALL' && path === '/api/factory/tools'
    for (const who of [member, stranger]) {
      const before = transactions.mock.callCount()
      const response = await app.request(url, { method: isTools ? 'POST' : method, headers: named(who), ...(method !== 'GET' && { body: '{}' }) })
      assert.equal(transactions.mock.callCount() - before, who === member && !isTools ? 1 : 0)
      if (who === member && isStatus) {
        assert.equal(response.status, 200)
        assert.equal(response.headers.get('cache-control'), 'no-store')
        assert.deepEqual(await response.json(), { enabled: false, mayUse: false, mayEnable: false, mayBuild: false, mayTest: false })
      } else if (isTools) {
        assert.equal(response.status, 401)
        assert.equal((await response.json() as { error: { code: string } }).error.code, 'tools_closed')
      } else {
        assert.equal(response.status, 404, method + ' ' + path)
        assert.deepEqual(await response.json(), { error: { code: 'not_found', message: 'Nothing is here.' } }, method + ' ' + path)
      }
    }
  }
})
