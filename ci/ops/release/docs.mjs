import { settle } from './address.mjs'
import { MINUTE, answerWithin, ask } from './platform.mjs'
import { SETTLE } from './settle.mjs'

export function settleDocs({ site, sha, io, now = Date.now, pause }) {
  const waitMs = 2 * MINUTE
  const end = now() + waitMs
  const read = (path, accept) => ask(site, path, {
    timeout: Math.min(answerWithin.ms, Math.max(0, end - now())),
    init: { cache: 'no-store', headers: { connection: 'close', accept } },
  })
  const look = async () => {
    const stamp = await read('/version.json', 'application/json')
    if (stamp.status !== 200 || stamp.json?.commit !== sha || stamp.json.dirty !== false) return 'version'
    for (const type of ['text/html', 'text/markdown']) {
      const page = await read('/', type)
      if (page.status !== 200 || !page.type.includes(type)) return type
    }
    return now() < end ? 'ready' : 'timeout'
  }
  return settle({ io, site, label: `docs at ${sha.slice(0, 7)}`, want: 'ready', look, waitMs, answers: SETTLE.answers, gapMs: SETTLE.gapSeconds * 1000, now, pause })
}
