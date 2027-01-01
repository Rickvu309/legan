import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { MailError, type MailMessage } from '../../platform/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { seedSigninAddress } from './accounts.ts'
import type { Outgoing } from './channel.ts'
import { setup, signIn } from './testing/support.ts'

const HOUR = 3_600_000
const RULES = 'doc-adss7zcu88o0n4'
const ORIGINAL = 'I changed Office rules.'
const GENERIC = 'I changed a document.'

type Answer = 'busy' | 'taken' | (() => Promise<void>)

function mailbox(now: () => number) {
  const remembered = new Map<string, { bytes: string; at: number }>()
  const pending = new Set<string>()
  const tries: MailMessage[] = []
  const taken: MailMessage[] = []
  const answers: Answer[] = []
  const send = async (mail: MailMessage) => {
    tries.push(mail)
    const key = mail.idempotencyKey
    assert.ok(key)
    if (pending.has(key)) throw new MailError(409, 'concurrent_idempotent_requests')
    const bytes = JSON.stringify(mail)
    const first = remembered.get(key)
    if (first && now() - first.at < 24 * HOUR) {
      if (first.bytes !== bytes) throw new MailError(409, 'invalid_idempotent_request', false, true)
      return
    }
    pending.add(key)
    try {
      const answer = answers.shift()
      if (answer === 'busy') throw new MailError(429, 'daily_quota_exceeded')
      if (typeof answer === 'function') await answer()
      remembered.set(key, { bytes, at: now() })
      taken.push(mail)
      if (answer === 'taken') throw new MailError(null, 'no answer')
    } finally {
      pending.delete(key)
    }
  }
  return { send, tries, taken, answers }
}

async function writing(t: TestContext, text = `I changed ${RULES}.`) {
  const s = await setup(t, { telegram: false, taskEmailFrom: 'task@example.test' })
  const { platform, records, sender, conversation, files } = s
  const to = 'reader@example.test'
  const { accountId } = await signIn(s, to)
  const { clock, db } = platform
  const box = mailbox(() => clock.now().getTime())
  platform.mail.send = box.send
  const key = `mail:${accountId}`
  const thread = { accountId, channel: 'email', workItemId: null, address: { to, subject: 'Request', lastMessageId: null, references: [] } }
  let writes = 0
  const put = async (collection: string, id: string, data: Record<string, unknown> | null) => {
    const [result] = await records.mutate<string>(accountId, 'browser', [{ mutationId: `w-${++writes}`, collection, id, ...(data ? { op: 'put' as const, data } : { op: 'delete' as const }) }])
    assert.equal(result?.status, 'applied')
  }
  const name = (title: string, issue: string | null = null, id = RULES) => put('documents', id, { title, issue, owner: null, body: [{ type: 'p', text: 'Open at eight.' }] })
  await put('issues', 'SHUT-1', { title: 'Private', importedPrivate: true, project: null })
  await name('Office rules')
  const hide = () => name('Office rules', 'SHUT-1')
  const share = () => put('issues', 'SHUT-1', { title: 'Private', importedPrivate: false, project: null })
  const outgoing: Outgoing = { text, files: [] }
  const attach = async () => {
    const file = await files.put(accountId, { name: 'hours.txt', body: Buffer.from('Eight'), source: 'upload' })
    outgoing.files.push({ fileId: file.id, name: 'hours.txt' })
  }
  const send = () => sender.send(key, thread, outgoing, 'outside')
  const notice = async () => {
    assert.ok(await seedSigninAddress(db, accountId, to, clock.now()))
    await db.tx(tx => conversation.record(tx, accountId, { key, channel: 'email', text, author: 'legan', origin: 'outside', kind: 'message', itemId: null, content: { files: [] }, at: clock.now() }))
    let attempt = 0
    return async () => {
      const subject = await conversation.shown(accountId, `News about ${RULES}`)
      const stop = { label: 'Stop', url: `https://example.test/stop/${++attempt}` }
      return sender.sendRecorded(key, thread, { ...outgoing, titled: subject.titled, notice: { subject: subject.text, stop } })
    }
  }
  const start = async (answer: 'busy' | 'taken', write = send) => {
    box.answers.push(answer)
    await assert.rejects(write(), { reason: answer === 'busy' ? 'daily_quota_exceeded' : 'no answer' })
    assert.equal(box.taken.length, answer === 'taken' ? 1 : 0)
  }
  const legacy = async () => {
    assert.equal((await db.query("update channels_sends set payload = payload - 'titled' where key = $1", [key])).rowCount, 1)
  }
  const check = async (result: string, expected: 'sent' | 'unknown', attempts: number, accepted: 0 | 1) => {
    assert.equal(box.taken.length, accepted)
    assert.equal(box.tries.length, attempts)
    const id = box.tries[0]?.headers?.['Message-ID']
    assert.ok(id)
    for (const mail of box.tries) {
      assert.equal(mail.idempotencyKey, key)
      assert.equal(mail.headers?.['Message-ID'], id)
    }
    assert.equal(result, expected)
    const { rows } = await db.query<{ status: string; payload: { text: string; subject: string } }>('select status, payload from channels_sends where key = $1', [key])
    assert.equal(rows[0]?.status, expected === 'sent' ? 'sent' : 'sending')
    assert.equal((await db.query('select 1 from channels_outbound where account_id = $1', [accountId])).rowCount, expected === 'sent' ? 1 : 0)
    if (expected === 'sent') {
      assert.equal(rows[0]?.payload.text, box.taken[0]?.text)
      assert.equal(rows[0]?.payload.subject, box.taken[0]?.subject)
    }
  }
  const hours = (n: number) => clock.advance(n * HOUR)
  return { ...box, send, start, check, hours, legacy, hide, share, name, attach, notice, db, key }
}

for (const shared of ['still shared', 'shared again']) {
  test(`a renamed document that is ${shared} keeps its place in a mail`, async t => {
    const c = await writing(t)
    await c.start('busy')
    if (shared === 'shared again') {
      await c.hide()
      await c.share()
      await c.name('New rules', 'SHUT-1')
    } else await c.name('New rules')
    await c.check(await c.send(), 'sent', 2, 1)
    assert.equal(c.taken[0]?.text, ORIGINAL)
  })
}

test('a sentence that says “a document” from the start stays so', async t => {
  const c = await writing(t)
  await c.hide()
  await c.start('busy')
  await c.share()
  await c.check(await c.send(), 'sent', 2, 1)
  assert.deepEqual(c.tries.map(mail => mail.text), [GENERIC, GENERIC])
})

test('an ordinary mail keeps every byte on another try', async t => {
  const c = await writing(t, 'Here are the hours.')
  await c.attach()
  await c.start('taken')
  c.hours(13)
  await c.check(await c.send(), 'sent', 2, 1)
  assert.equal(c.taken[0]?.attachments?.[0]?.filename, 'hours.txt')
  assert.equal(JSON.stringify(c.tries[1]), JSON.stringify(c.tries[0]))
})

test('an older mail with the same words can still be confirmed', async t => {
  const c = await writing(t)
  await c.start('taken')
  await c.legacy()
  c.hours(13)
  await c.check(await c.send(), 'sent', 2, 1)
  assert.equal(c.taken[0]?.text, ORIGINAL)
})

test('a notice with the same words keeps every byte including its stop link', async t => {
  const c = await writing(t, 'Here is the news.')
  const send = await c.notice()
  await c.start('taken', send)
  c.hours(13)
  await c.check(await send(), 'sent', 2, 1)
  assert.equal(c.taken[0]?.subject, 'News about Office rules')
  assert.equal(JSON.stringify(c.tries[1]), JSON.stringify(c.tries[0]))
})

test('a deleted mail keeps no text', async t => {
  const c = await writing(t)
  c.answers.push(async () => {
    const cleared = await c.db.query("update channels_sends set payload = '{}', text_deleted_at = now() where key = $1 and status = 'sending' and text_deleted_at is null", [c.key])
    assert.equal(cleared.rowCount, 1)
  })
  assert.equal(await c.send(), 'sent')
  assert.equal(c.tries.length, 1)
  assert.equal(c.taken.length, 1)
  assert.equal(c.taken[0]?.text, ORIGINAL)
  const { rows } = await c.db.query('select status, payload, text_deleted_at is not null as cleared from channels_sends where key = $1', [c.key])
  assert.deepEqual(rows, [{ status: 'sent', payload: {}, cleared: true }])
})

test('mail for a workspace owner names a member’s document only while shared with the owner', async t => {
  const s = await setup(t, { telegram: false, taskEmailFrom: 'task@example.test' })
  const owner = await signIn(s, 'reader@example.test')
  const { accountId: person } = await signIn(s, 'author@example.test')
  const workspace = owner.accountId
  const created = await s.app.request('/api/auth/workspace', { method: 'POST', headers: owner.headers, body: JSON.stringify({ name: 'Studio' }) })
  assert.equal(created.status, 201)
  const members = membersFor(s.platform.db, workspace)
  await members.allowSeveral()
  await members.join(person, 'Member')
  const shown = async () => (await s.conversation.shown(workspace, `I changed ${RULES}.`)).text
  const [document] = await s.records.mutate<string>({ workspace, person }, 'browser', [{
    mutationId: 'create', collection: 'documents', id: RULES, op: 'put',
    data: { title: 'Office rules', owner: person, body: [], visibility: 'Restricted', draft: false, access: [] },
  }])
  assert.equal(document?.status, 'applied')
  assert.equal(await shown(), GENERIC)
  let baseRev = document.record.rev
  for (const allowed of [true, false]) {
    const access = allowed ? [{ person: workspace, role: 'Can view' }] : []
    const [result] = await s.records.mutate<string>({ workspace, person }, 'browser', [{
      mutationId: 'access-' + baseRev, collection: 'documents', id: RULES, op: 'patch', baseRev, data: { access },
    }])
    assert.equal(result?.status, 'applied')
    assert.equal(await shown(), allowed ? ORIGINAL : GENERIC)
    baseRev = result.record.rev
  }
})
