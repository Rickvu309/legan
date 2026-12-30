import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DAY, mailing } from './testing/mailing.ts'

const HEADERS: Record<string, { header: (address: string) => string; sign: string }> = {
  'Gmail in English, broken inside the address': { header: address => `On Tue, Dec 15, 2026 at 9:12 AM Legan <\n${address}> wrote:`, sign: '> ' },
  'Outlook in English': { header: () => 'From: Legan <task@in.legan.app>\nSent: Tuesday, December 15, 2026 9:12 AM\nTo: An <an@khachhang.vn>\nSubject: Re: Lease', sign: '' },
  'Gmail in Vietnamese on one line': { header: address => `Vào Th 3, 15 thg 12, 2026 vào lúc 09:12 Legan <${address}> đã viết:`, sign: '> ' },
  'Gmail in Vietnamese, broken inside the address': { header: address => `Vào Th 3, 15 thg 12, 2026 vào lúc 09:12 Legan <\n${address}> đã viết:`, sign: '> ' },
}

for (const [program, { header, sign }] of Object.entries(HEADERS)) test(`the next day’s reply to a result is only what the person wrote: ${program}`, async t => {
  const c = await mailing(t)
  const result = await c.finish(await c.started())
  c.clock.advance(DAY)
  const quote = `${header(result.replyTo ?? '')}\n\n${result.text.split('\n').map(line => sign + line).join('\n')}`
  await c.post('m2', `Thêm mục tiền cọc.\n\n${quote}`.replaceAll('\n', '\r\n'), { to: result.replyTo, answers: result.headers?.['Message-ID'] })
  assert.equal((await c.seen(await c.claimed())).message, 'Thêm mục tiền cọc.')
})
