import { writeFileSync } from 'node:fs'

const real = globalThis.fetch
globalThis.fetch = (address, options) => {
  if (process.env.STAMP_FILE && typeof options?.body === 'string' && options.body.includes('"t3_thread_launch"')) writeFileSync(process.env.STAMP_FILE, String(Date.now()))
  return real(address, options)
}
