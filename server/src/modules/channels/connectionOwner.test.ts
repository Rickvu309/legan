import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { identity } from '../identity/index.ts'
import { BOT_TOKEN, fixture, sendEmail, setup, signIn } from './testing/support.ts'

const connections = {
  'GET /channels': undefined,
  'GET /channels/email/held': undefined,
  'POST /channels/email/held/:id/allow': undefined,
  'POST /channels/email/senders': { address: 'added@example.invalid' },
  'DELETE /channels/email/senders/:address': undefined,
  'GET /channels/telegram/bot/points': undefined,
  'POST /channels/telegram/bot': { token: BOT_TOKEN },
  'DELETE /channels/telegram/bot': undefined,
}

const other = ['POST /channels/app/messages', 'POST /channels/email/inbound', 'POST /channels/telegram/hook/:hookId']

test('every channel address is accounted for', async t => {
  const { app } = await setup(t)
  const routes = app.routes.filter(r => r.path.startsWith('/api/channels')).map(r => r.method + ' ' + r.path.slice(4))
  assert.deepEqual([...new Set(routes)].toSorted(), [...Object.keys(connections), ...other].toSorted())
})

test('only the workspace Owner manages email and Telegram connections', async t => {
  const start = identity.start.bind(identity)
  const roles = new Map<AccountId, 'Admin' | 'Member'>()
  let owner: AccountId
  let readers = 0
  const scope = new AsyncLocalStorage<'request' | 'reader'>()
  t.mock.method(identity, 'start', (...args: Parameters<typeof start>) => {
    const people = start(...args)
    const read = people.requireReader
    people.requireReader = async ctx => {
      readers++
      const reader = await scope.run('reader', () => read(ctx))
      return roles.has(reader.person) ? { ...reader, workspace: owner } : reader
    }
    const membership = people.membershipIn
    people.membershipIn = async (tx, reader) => {
      const role = roles.get(reader.person)
      return role ? { role, sole: false, rightsRevision: '1', factory: false } : membership(tx, reader)
    }
    return people
  })
  const s = await setup(t, { thread: 'on' })
  const signed = await signIn(s, 'owner@example.invalid')
  owner = signed.accountId
  const call = (headers: Record<string, string>, route: string, body?: string) => {
    const [method, path] = route.split(' ')
    return s.app.request('/api' + path, { headers: { ...headers, 'content-type': 'application/json' }, method, body })
  }
  const checks: number[] = []
  const allowed = async (route: string, status: number, body?: unknown) => {
    const before = readers
    const response = await call(signed.headers, route, JSON.stringify(body))
    assert.equal(response.status, status, route)
    checks.push(readers - before)
    return response
  }
  await sendEmail(s, fixture('1-new-request.eml'), { to: await s.handle.replyAddress(owner, 'ISS-1') })
  const listed = await allowed('GET /channels/email/held', 200)
  const { held } = await listed.json() as { held: { id: string }[] }
  assert.equal(held.length, 1)
  const allow = 'POST /channels/email/held/' + held[0]!.id + '/allow'
  const remove = 'DELETE /channels/email/senders/added%40example.invalid'
  await allowed('POST /channels/email/senders', 201, connections['POST /channels/email/senders'])
  await allowed('POST /channels/telegram/bot', 201, connections['POST /channels/telegram/bot'])
  await allowed('GET /channels/telegram/bot/points', 200)
  const before = await (await allowed('GET /channels', 200)).text()
  let otherQueries = 0
  const { db } = s.platform
  const query = db.query.bind(db)
  t.mock.method(db, 'query', (sql: string, params?: readonly unknown[]) => {
    if (scope.getStore() === 'request') otherQueries++
    return query(sql, params)
  })
  const tx = t.mock.method(db, 'tx')
  const effects = () => [otherQueries, tx.mock.callCount(), s.telegramCalls.length, s.platform.mail.sent.length]
  for (const role of ['Admin', 'Member'] as const) {
    const { accountId, headers } = await signIn(s, role.toLowerCase() + '@example.invalid')
    roles.set(accountId, role)
    const message = await call(headers, 'POST /channels/app/messages', JSON.stringify({ id: 'message-' + role, text: 'Hello' }))
    assert.equal(message.status, 201)
    const refused = async (route: string, body?: string) => {
      const counts = effects()
      const response = await scope.run('request', () => call(headers, route, body))
      assert.equal(response.status, 403, role + ' ' + route)
      assert.deepEqual(await response.json(), { error: { code: 'forbidden', message: 'Only the workspace Owner can manage email and Telegram connections.' } })
      assert.deepEqual(effects(), counts, route)
    }
    for (const [route, body] of Object.entries(connections)) {
      const path = route.replace(':id', 'missing').replace(':address', 'missing%40example.invalid')
      await t.test(role + ' ' + route, async () => {
        await refused(path, JSON.stringify(body))
        if (body) await refused(path, '{')
        if (route.includes(':id')) await refused(allow)
        if (route.includes(':address')) await refused(remove)
      })
    }
  }
  assert.equal(await (await allowed('GET /channels', 200)).text(), before)
  await allowed(allow, 201)
  await allowed(remove, 204)
  await allowed('DELETE /channels/telegram/bot', 204)
  assert.deepEqual(checks, Array(9).fill(1))
})
