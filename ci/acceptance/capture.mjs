import { appendFileSync } from 'node:fs'

const real = globalThis.fetch
const mailLog = process.env.ACCEPTANCE_MAIL_LOG
const telegram = process.env.ACCEPTANCE_TELEGRAM_URL
let sent = 0

globalThis.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input)
  if (mailLog && url.startsWith('https://api.resend.com/')) {
    const headers = new Headers(init?.headers)
    appendFileSync(mailLog, JSON.stringify({ key: headers.get('idempotency-key'), at: new Date().toISOString(), body: JSON.parse(String(init?.body || '{}')) }) + '\n')
    return new Response(JSON.stringify({ id: `local-${++sent}` }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (telegram && url.startsWith('https://api.telegram.org/')) {
    const target = telegram + url.slice('https://api.telegram.org'.length)
    return input instanceof Request ? real(new Request(target, input), init) : real(target, init)
  }
  return real(input, init)
}
