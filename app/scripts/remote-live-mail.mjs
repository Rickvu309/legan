import { appendFileSync } from 'node:fs'
const real = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input)
  if (url.startsWith('https://api.resend.com/')) {
    appendFileSync(process.env.LEGAN_MAIL_LOG || '/tmp/legan-mail.jsonl', (init?.body || '') + '\n')
    return new Response(JSON.stringify({ id: 'local' }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return real(input, init)
}
