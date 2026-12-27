import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { lockRawFile, RAW_MAIL_FOLDER } from './store.ts'
import { sha256 } from './crypto.ts'
import { settleAll } from './testing/chatting.ts'
import { inThisOrder } from './testing/holding.ts'
import { account, sendEmail, setup, signIn, type Setup } from './testing/support.ts'

const AN = 'an@khachhang.vn'

const mail = (id: string, subject: string, from = AN) => [
  `Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=${from.split('@')[1]}`,
  `From: ${from}`, 'To: task@in.legan.app', `Subject: ${subject}`, `Message-ID: <${id}@mail.khachhang.vn>`, '', `${subject}, please.`, '',
].join('\r\n')

async function answer(s: Setup, raw: string, from = AN): Promise<unknown[]> {
  const res = await sendEmail(s, raw, { from })
  const { status, reason } = (await res.json()) as { status?: string; reason?: string | null }
  return [res.status, status, reason]
}

const senders = async (s: Setup) => (await s.platform.db.query('select account_id, address, verified_at is not null as allowed from channels_email_senders order by account_id')).rows

async function person(t: TestContext) {
  const s = await setup(t)
  const { accountId } = await signIn(s, AN)
  assert.deepEqual(await senders(s), [])
  return { s, accountId }
}

test('the first mails of a person all become work, also when they arrive together', async t => {
  const { s, accountId } = await person(t)
  const first = mail('one', 'Write the lease')
  let stranger: unknown[] = []
  const answers = await inThisOrder(s.platform, tx => lockRawFile(tx, `${RAW_MAIL_FOLDER}/${sha256(Buffer.from(first, 'latin1'))}.eml`), [
    () => answer(s, first),
    async () => {
      stranger = await answer(s, mail('other', 'Send me the lease', 'binh@example.com'), 'binh@example.com')
      return answer(s, mail('two', 'Order the paper'))
    },
    () => answer(s, mail('three', 'Book the room')),
  ])
  assert.deepEqual(answers, Array.from({ length: 3 }, () => [202, 'accepted', null]))
  assert.deepEqual(stranger, [202, 'held', 'unknown_sender'])
  assert.deepEqual(await senders(s), [{ account_id: accountId, address: AN, allowed: true }])
  await settleAll(s)
  const issues = await s.records.list(accountId, 'issues')
  assert.deepEqual(issues.map(issue => issue.data?.['title']).toSorted(), ['Book the room', 'Order the paper', 'Write the lease'])
})

test('a mail that waits for the first look at an account is only taken from an address the account allows', async t => {
  for (const [name, change] of Object.entries({
    'the person removed it': async () => {},
    'the person removed it and allows another one': (accountId, tx) => tx.query('insert into channels_email_senders (account_id, address, verified_at, created_at) values ($1, $2, now(), now())', [accountId, 'an@example.com']),
    'the person added it again and has not confirmed it': (accountId, tx) => tx.query('insert into channels_email_senders (account_id, address, created_at) values ($1, $2, now())', [accountId, AN]),
    'another account has confirmed it': (accountId, tx) => tx.query('insert into channels_email_senders (account_id, address, verified_at, created_at) values ($1, $2, now(), now())', [account(), AN]),
  } satisfies Record<string, (accountId: string, tx: Parameters<typeof lockRawFile>[0]) => Promise<unknown>>)) {
    const { s, accountId } = await person(t)
    const [waited] = await inThisOrder(s.platform, async tx => {
      await tx.query('insert into channels_accounts (account_id, seeded_at) values ($1, now())', [accountId])
      await change(accountId, tx)
    }, [() => answer(s, mail('one', 'Write the lease'))])
    assert.deepEqual(waited, [202, 'held', 'unknown_sender'], name)
    await settleAll(s)
    assert.deepEqual(await s.records.list(accountId, 'issues'), [], name)
  }
})

test('an address the person removed stays removed', async t => {
  const { s, accountId } = await person(t)
  assert.deepEqual(await answer(s, mail('one', 'Write the lease')), [202, 'accepted', null])
  assert.equal(await s.handle.removeSender(accountId, AN), true)
  assert.deepEqual(await answer(s, mail('two', 'Order the paper')), [202, 'held', 'unknown_sender'])
  assert.deepEqual(await senders(s), [])
})
