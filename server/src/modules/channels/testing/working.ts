import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { an, onTelegram, settleAll } from './chatting.ts'
import { postUpdate, privateMessage, runner, setup, signIn } from './support.ts'

export type Notice = { id: string; kind: string; subkind: string; itemId: string | null; channel: string; text: string; reason: string; heldBack: string | null; content: { path?: string } }

export async function atWork(t: TestContext, { telegram = true, title = 'Client memo', zone = 'UTC', thread }: { telegram?: boolean; title?: string; zone?: string | null; thread?: 'on' } = {}) {
  const s = await setup(t, thread ? { thread } : {})
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const named = await s.app.request('/api/auth/workspace', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Khach Hang', slug: 'khach-hang' }) })
  assert.ok(named.ok, await named.text())
  const computer = await runner(s, accountId)
  await computer.claim()
  if (telegram) await onTelegram(s, accountId)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'typed', collection: 'issues', id: 'ABC-12', op: 'put', data: { title, status: 'todo', team: null, priority: 'none', assignee: null, creator: null, labels: [] } }])
  let asked = 0
  const begins = async (more: { sessionId?: string; issueId?: string; mode?: 'chat' } = {}) => {
    s.platform.clock.advance(1000)
    return s.runs.start(accountId, { startedBy: accountId, sessionId: 'ses-1', issueId: 'ABC-12', agent: 'claude', title: 'Memo', message: 'Write it', requestId: `app-${++asked}`, ...more })
  }
  const claimed = async () => {
    const [spec] = await computer.claim()
    assert.ok(spec)
    s.platform.clock.advance(1000)
    return spec
  }
  const finishes = async (sessionId = 'ses-1') => {
    await begins({ sessionId })
    await computer.finish(await claimed(), 'Ready.')
  }
  const notices = async () => {
    const res = await s.app.request('/api/bot/history', { headers })
    return ((await res.json()) as { entries: Notice[] }).entries.filter(entry => entry.kind === 'notice').toReversed()
  }
  const patch = async (body: Record<string, unknown>) => {
    const res = await s.app.request('/api/bot/notices', { method: 'PATCH', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { status: res.status, body: (await res.json()) as Record<string, unknown> }
  }
  const look = async () => {
    await s.platform.outbox.drain()
    await s.conversation.lookAtNotices()
    await s.platform.outbox.drain()
  }
  const drain = async () => {
    await s.platform.outbox.drain()
    s.platform.clock.advance(30_000)
    await look()
  }
  const at = async (time: string) => {
    s.platform.clock.advance(Date.parse(time) - s.platform.clock.now().getTime())
    await look()
  }
  if (zone) assert.equal((await patch({ zone })).status, 200)
  await s.runs.start(accountId, { startedBy: accountId, sessionId: 'ses-0', agent: 'claude', title: 'Before', message: 'Hello' })
  const first = await claimed()
  await computer.finish(first, 'Hello.')
  await drain()
  assert.deepEqual(await notices(), [], 'what ended before notices began is not told')
  s.telegramCalls.length = 0
  let id = 200
  const write = async (text: string, more: Record<string, unknown> = {}) => {
    s.platform.clock.advance(1000)
    await postUpdate(s, privateMessage(an, { text, ...more }, ++id))
    await settleAll(s)
  }
  return { s, accountId, headers, computer, begins, claimed, finishes, notices, patch, look, drain, at, write }
}
