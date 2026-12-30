import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { BotEntry } from '../../../../shared/index.ts'
import type { Queryable } from '../../platform/index.ts'
import { LATEST_RUNNER_VERSION, type RunSpec } from '../machines/index.ts'
import { CLAUDE, fixture, linkBot, postUpdate, privateMessage, readFiles, runner, sendEmail, setup, signIn, type Setup, type TelegramUser } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const REPLY = fixture('2-reply.eml')
const an: TelegramUser = { id: 7000000001, username: 'an_vn' }
const MIRAS = 'claude/hub/guest_anna'
const MIRA = { mark: 'guest_anna', name: 'Mira', state: 'answers', forms: [{ form: 'anthropic', kind: 'key' }] }
const SILENT = { state: 'silent' }
const REFUSED = { state: 'refused' }
const DOES_NOT_ANSWER = 'Mira’s hub doesn’t answer.'
const NO_LONGER = 'Your computer no longer uses Mira’s hub. Ask its owner for a new code, or choose where this work runs, then send it again.'

async function bench(t: TestContext) {
  const s = await setup(t, { router: true })
  s.platform.config.hub.mode = 'on'
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  await linkBot(s, accountId, an)
  await s.platform.outbox.drain()
  const computer = await runner(s, accountId)
  const poll = async (over: object | null = {}) => {
    const body = { agents: [CLAUDE], running: [], version: LATEST_RUNNER_VERSION, closes: true, hub: { rev: null, state: null, uses: over && { ...MIRA, ...over } } }
    const res = await s.app.request('/api/runner/poll', { method: 'POST', headers: { authorization: `Bearer ${computer.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return ((await res.json()) as { commands: { type: string; run: RunSpec }[] }).commands.flatMap(command => (command.type === 'run' ? [command.run] : []))
  }
  const heard = async () => {
    while (await s.handle.processNext());
    await s.platform.outbox.drain()
  }
  await poll()
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'routes', op: 'put', collection: 'settings', id: 'computer', data: { agent: 'claude', models: {}, routes: { message: { agent: 'claude', source: MIRAS, model: null } } } }])
  await sendEmail(s, NEW)
  await postUpdate(s, privateMessage(an, { text: 'Làm báo cáo tháng 12' }, 501))
  await heard()
  await readFiles(s, accountId)
  for (let given = await poll(); given.length; given = await poll()) for (const spec of given) {
    assert.equal(spec.hub?.name, 'Mira')
    await computer.finish(spec, 'Xong.')
  }
  await heard()
  const issues = await s.records.list(accountId, 'issues')
  const byMail = issues.find(issue => (issue.data?.['source'] as { kind: string } | undefined)?.kind === 'email')!.id
  const byChat = issues.find(issue => issue.id !== byMail)!.id
  const [mails, calls] = [s.platform.mail.sent.length, s.telegramCalls.length]
  assert.ok(mails && calls)
  const said = () => [
    s.platform.mail.sent.slice(mails).map(mail => mail.text),
    s.telegramCalls.slice(calls).flatMap(call => (call.method === 'sendMessage' ? [String(call.body['text'])] : [])),
  ]
  const reply = async () => {
    const address = await s.handle.replyAddress(accountId, byMail)
    await sendEmail(s, REPLY.replaceAll('task+w-7kq2xz9mpa@in.legan.app', address), { to: address })
    const { rows } = await s.platform.db.query<{ id: string }>('select max(telegram_message_id::bigint)::text as id from channels_outbound where work_item_id = $1', [byChat])
    await postUpdate(s, privateMessage(an, { text: 'Thêm phần chi phí', reply_to_message: { message_id: Number(rows[0]?.id) } }, 502))
    await heard()
  }
  const look = async () => { s.platform.clock.advance(5_000); for (let i = 0; i < 5; i++) await s.runs.sweep() }
  const becomes = async (over: object | null) => {
    assert.deepEqual(await poll(over), [])
    await look()
    await s.platform.outbox.drain()
  }
  const waiting = async () => (await s.records.list(accountId, 'agentRuns')).flatMap(({ id, data }) => (data?.['state'] === 'queued' ? [{ id, issue: String((data['choice'] as { kind?: string } | undefined)?.kind === 'message' && data['issue']) }] : []))
  const toldToWait = async () => {
    await becomes(SILENT)
    await reply()
    const now = said()
    assert.deepEqual(now.map(list => [list.length, list[0]?.includes(DOES_NOT_ANSWER)]), [[1, true], [1, true]])
    assert.equal((await waiting()).length, 2)
    return now
  }
  return { ...s, accountId, headers, byMail, byChat, said, reply, becomes, look, waiting, toldToWait, poll }
}

type Bench = Awaited<ReturnType<typeof bench>>

const history = async (b: Bench) => ((await (await b.app.request('/api/bot/history', { headers: b.headers })).json()) as { entries: BotEntry[] }).entries

const WRITES_ENTRY = /insert into \w+_entries \(id/

function stopAfterWriting(t: TestContext, { db }: Setup['platform']): () => boolean {
  const [query, tx] = [db.query.bind(db), db.tx.bind(db)]
  let isStopped = false
  const wrote = (sql: string, rowCount: number) => !isStopped && WRITES_ENTRY.test(sql) && rowCount > 0
  const stop = () => {
    isStopped = true
    throw new Error('The server stopped.')
  }
  t.mock.method(db, 'query', async (sql: string, params?: readonly unknown[]) => {
    const result = await query(sql, params)
    if (wrote(sql, result.rowCount)) stop()
    return result
  })
  t.mock.method(db, 'tx', async <T>(fn: Parameters<typeof tx<T>>[0]): Promise<T> => {
    let writes = false
    const done = await tx<T>(inside => fn({
      ...inside,
      async query(sql: string, params?: readonly unknown[]) {
        const result = await inside.query(sql, params)
        writes ||= wrote(sql, result.rowCount)
        return result
      },
    } as typeof inside & Queryable))
    if (writes) stop()
    return done
  })
  return () => isStopped
}

for (const by of ['email', 'telegram'] as const) for (const deletes of ['nothing', 'the message', 'the whole conversation'] as const) test(`the reason by ${by} that another person’s hub is gone, with the server stopped before it goes out and ${deletes} deleted, is sent ${deletes === 'nothing' ? 'once' : 'to nobody'} after the restart`, async t => {
  const b = await bench(t)
  await b.toldToWait()
  const drop = by === 'email' ? b.byChat : b.byMail
  for (const run of await b.waiting()) if (run.issue === drop) await b.runs.stop(b.accountId, run.id as Parameters<typeof b.runs.stop>[1])
  await b.platform.outbox.drain()
  const reasons = () => b.said().flat().filter(text => text.includes(`has not started yet. ${NO_LONGER}`)).length
  const before = new Set((await history(b)).map(entry => entry.id))
  const added = async () => (await history(b)).filter(entry => !before.has(entry.id))
  const isStopped = stopAfterWriting(t, b.platform)
  await b.becomes(REFUSED)
  assert.ok(isStopped())
  assert.equal(reasons(), 0)
  const written = await added()
  assert.deepEqual(written.map(entry => entry.channel), [by])
  if (deletes !== 'nothing') assert.ok((await b.app.request(`/api/bot/entries${deletes === 'the message' ? `/${written[0]!.id}` : ''}`, { method: 'DELETE', headers: b.headers })).ok)
  for (let n = 0; n < 2; n++) {
    b.platform.clock.advance(60_001)
    await b.platform.outbox.drain()
    assert.equal(reasons(), deletes === 'nothing' ? 1 : 0)
    assert.equal((await added()).length, deletes === 'nothing' ? 1 : 0)
  }
  assert.deepEqual(await b.platform.outbox.waiting(['runs.waiting.channels']), [])
})
