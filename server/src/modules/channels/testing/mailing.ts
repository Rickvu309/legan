import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import type { RunSpec } from '../../machines/index.ts'
import { an, onTelegram, settleAll, texts } from './chatting.ts'
import { postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Setup, type SetupOptions } from './support.ts'

export const DAY = 24 * 60 * 60_000
export const MINUTE = 60_000
export const SUBJECT = 'Hợp đồng thuê'

export type Mail = { to?: string | undefined; from?: string; subject?: string; answers?: string | undefined; file?: string }

export const idOf = (name: string): string => `<${name}@mail.khachhang.vn>`

export async function arrives(s: Setup, name: string, text: string, { to = 'task@in.legan.app', from = 'an@khachhang.vn', subject = `Re: ${SUBJECT}`, answers, file }: Mail = {}): Promise<number> {
  const raw = [
    `Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=${from.split('@')[1]}`,
    `From: An <${from}>`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Message-ID: ${idOf(name)}`,
    ...(answers ? [`In-Reply-To: ${answers}`, `References: ${answers}`] : []),
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary=b',
    '',
    '--b',
    'Content-Type: text/plain; charset=utf-8',
    '',
    text,
    ...(file ? ['--b', 'Content-Type: text/plain', `Content-Disposition: attachment; filename="${file}"`, '', 'Khoản 4'] : []),
    '--b--',
    '',
  ].join('\r\n')
  return (await sendEmail(s, Buffer.from(raw), { to, from })).status
}

export async function mailing(t: TestContext, options: SetupOptions = {}) {
  const s = await setup(t, options)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await onTelegram(s, accountId)
  s.telegramCalls.length = 0
  const mails = s.platform.mail.sent
  mails.length = 0
  let id = 500
  const post = async (name: string, text: string, mail?: Mail) => {
    assert.equal(await arrives(s, name, text, mail), 202)
    await settleAll(s)
  }
  const write = async (text: string, repliesTo?: number) => {
    s.telegramCalls.length = 0
    await postUpdate(s, privateMessage(an, { date: Math.floor(s.platform.clock.now().getTime() / 1000), text, ...(repliesTo && { reply_to_message: { message_id: repliesTo } }) }, ++id))
    await settleAll(s)
    return texts(s)
  }
  const items = async () => (await s.records.list(accountId, 'issues')).map(item => item.id).toSorted()
  const claimed = async (): Promise<RunSpec> => {
    const [run] = await computer.claim()
    assert.ok(run)
    return run
  }
  const seen = async (run: RunSpec) => {
    const view = await s.runs.get(accountId, run.id)
    assert.ok(view)
    return view
  }
  const finish = async (run: RunSpec, text = 'Xong.') => {
    await computer.finish(run, text)
    await settleAll(s)
    const mail = mails.at(-1)
    assert.ok(mail)
    return mail
  }
  const started = async () => {
    await post('m1', 'Rà soát hợp đồng thuê.', { subject: SUBJECT })
    return claimed()
  }
  const lastOnTelegram = async () => Number((await s.platform.db.query<{ id: string }>('select telegram_message_id as id from channels_outbound where telegram_message_id is not null order by telegram_message_id desc limit 1')).rows[0]?.id)
  return { s, accountId, computer, clock: s.platform.clock, mails, post, write, items, claimed, seen, finish, started, lastOnTelegram }
}
