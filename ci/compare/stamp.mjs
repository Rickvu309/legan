import { subscribe } from 'node:diagnostics_channel'
import { appendFileSync, writeFileSync } from 'node:fs'

const file = process.env.STAMP_FILE
if (file) {
  const note = text => appendFileSync(process.env.STAMP_NOTES, `${process.pid} ${text}\n`)
  const seen = (way, address, body) => {
    const text = typeof body === 'string' ? body : body instanceof Uint8Array ? Buffer.from(body).toString() : ''
    note(`${way} ${address} ${text.length} ${/"name":"(\w+)"/.exec(text)?.[1] ?? typeof body}`)
    if (text.includes('"t3_thread_launch"')) writeFileSync(file, String(Date.now()))
  }
  note(`loaded ${process.argv.slice(1, 4).join(' ')}`)
  const real = globalThis.fetch
  globalThis.fetch = (address, options) => {
    seen('fetch', address?.url ?? address, options?.body)
    return real(address, options)
  }
  subscribe('undici:request:create', ({ request }) => seen('undici', `${request.origin}${request.path}`, request.body))
  subscribe('http.client.request.start', ({ request }) => note(`http ${request.path}`))
}
