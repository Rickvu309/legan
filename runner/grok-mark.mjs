import { randomBytes, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { GROK_GREETING, RENEW_WITHIN_S, grokCheckEnv, grokEmptyFolder, grokLeaves, grokLook, grokState, grokUse, renewsWithin } from './grok-account.mjs'
import { isBusy } from './in-use.mjs'
import { startKept } from './launch.mjs'

const LIMIT_MS = 30_000
const AGAIN_MS = 600
const LOOK_MS = 1000
const CLOSES_MS = 3000
const LATE_MS = 30_000
const LOOKS = 3
const LATER_MS = 15_000
const UNANSWERED = ['unclear', 'busy', 'silent']
const MOST_BYTES = 1_000_000
const SECRET = 'x-legan-check'
const HERE = '127.0.0.1'
const GATES = Object.fromEntries(['USER_PROMPTS', 'ASSISTANT_RESPONSES', 'TOOL_DETAILS', 'TOOL_CONTENT'].map(name => [`OTEL_LOG_${name}`, '0']))
const parsed = line => { try { return JSON.parse(line) } catch { return null } }

function fieldsOf(bytes) {
  const found = []
  let at = 0
  const number = () => {
    for (let value = 0, scale = 1; at < bytes.length && scale < 2 ** 50; scale *= 128) {
      const byte = bytes[at++]
      value += (byte & 127) * scale
      if (byte < 128) return value
    }
    throw new Error('not a record')
  }
  const long = () => {
    for (let read = 0; at < bytes.length && read < 10; read++) if (bytes[at++] < 128) return null
    throw new Error('not a record')
  }
  while (at < bytes.length) {
    const tag = number()
    const kind = tag % 8
    const length = kind === 0 ? null : kind === 1 ? 8 : kind === 2 ? number() : kind === 5 ? 4 : NaN
    if (length === null) { long(); continue }
    if (!(at + length <= bytes.length)) throw new Error('not a record')
    if (kind === 2) found.push([Math.floor(tag / 8), bytes.subarray(at, at + length)])
    at += length
  }
  return found
}

const inside = (bytes, wanted) => fieldsOf(bytes).filter(([field]) => field === wanted).map(([, value]) => value)
const within = (bytes, path) => path.reduce((parts, field) => parts.flatMap(part => inside(part, field)), [bytes])
const WANTED = ['user.id', 'team.id', 'auth_method']

function namedIn(bytes) {
  return within(bytes, [1, 2, 2]).flatMap(record => {
    const said = {}
    for (const attribute of inside(record, 6)) {
      const name = inside(attribute, 1)[0]?.toString()
      if (WANTED.includes(name)) said[name] = within(attribute, [2, 1])[0]?.toString()
    }
    const signsIn = inside(record, 12)[0]?.toString() === 'grok_code.auth'
    return signsIn || said['user.id'] !== undefined ? [{ user: said['user.id'] || null, team: said['team.id'] || null, method: signsIn ? said.auth_method ?? null : undefined }] : []
  })
}

async function listen() {
  const secret = randomBytes(32).toString('hex')
  const heard = []
  const waiting = new AbortController()
  const knows = given => typeof given === 'string' && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret))
  const server = createServer((req, res) => {
    const answer = status => res.writeHead(status, { 'content-type': 'application/x-protobuf', ...(status !== 200 && { connection: 'close' }) }).end()
    if (req.method !== 'POST' || req.url !== '/v1/logs' || !knows(req.headers[SECRET])) { req.resume(); return answer(404) }
    const parts = []
    let bytes = 0
    req.on('error', () => {}).on('data', part => {
      bytes += part.length
      if (bytes > MOST_BYTES) { heard.push(null); req.destroy(); return waiting.abort() }
      parts.push(part)
    }).on('end', () => {
      try { heard.push(...namedIn(Buffer.concat(parts))) } catch { heard.push(null) }
      parts.length = 0
      answer(200)
      if (heard.length) waiting.abort()
    })
  })
  server.on('clientError', (_error, socket) => socket.destroy())
  server.listen(0, HERE)
  await once(server, 'listening')
  return { heard, any: waiting.signal, secret, address: `http://${HERE}:${server.address().port}`, close: () => { server.closeAllConnections(); server.close() } }
}

function streamEnv({ address, secret }, scratch, renewS) {
  const own = grokCheckEnv(scratch)
  const past = [own.no_proxy || own.NO_PROXY, HERE].filter(Boolean).join(',')
  return {
    ...own, ...renewsWithin(renewS), ...GATES, NO_PROXY: past, no_proxy: past,
    GROK_EXTERNAL_OTEL: '1', OTEL_LOGS_EXPORTER: 'otlp', OTEL_METRICS_EXPORTER: 'none', OTEL_TRACES_EXPORTER: 'none',
    OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf', OTEL_EXPORTER_OTLP_ENDPOINT: address, OTEL_EXPORTER_OTLP_HEADERS: `${SECRET}=${secret}`, OTEL_BLRP_SCHEDULE_DELAY: '100',
  }
}

function markOf(heard, team, seal) {
  if (!heard.length || team === undefined) return null
  const [first] = heard
  if (heard.some(one => !one?.user || one.user !== first.user || one.team !== team || (one.method !== undefined && one.method !== 'cached_token'))) return null
  return heard.some(({ method }) => method === 'cached_token') ? seal(JSON.stringify(['grok', first.user, team])) : null
}

async function ask({ command, scratch, seal, signal, limitMs, againMs, lateMs, renewS }) {
  const cwd = grokEmptyFolder(scratch)
  const receiver = await listen()
  const over = AbortSignal.any([AbortSignal.timeout(limitMs), ...(signal ? [signal] : [])])
  let launched = null
  let greeted = false
  try {
    launched = startKept(command, ['agent', 'stdio'], { cwd, env: streamEnv(receiver, scratch, renewS), use: grokUse('ask', limitMs) })
    if (!launched) return { state: 'unclear' }
    const { child, closed } = launched
    const answers = new Map()
    child.stderr.resume()
    createInterface({ input: child.stdout }).on('line', line => { const said = parsed(line); answers.get(said?.id)?.(said) })
    let busy = null
    const ends = Promise.race([closed, once(over, 'abort')]).then(result => { busy = result?.busy ?? null; return null }, () => null)
    let id = 0
    const question = (method, params) => {
      const mine = ++id
      const answer = new Promise(ok => answers.set(mine, ok))
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: mine, method, params })}\n`)
      return Promise.race([answer, ends])
    }
    const methods = over.aborted ? null : (await question('initialize', GROK_GREETING))?.result?.authMethods
    if (busy) return { state: isBusy(busy) ? 'busy' : 'unclear' }
    greeted = !!methods
    if (!Array.isArray(methods)) return { state: 'unclear' }
    if (!methods.some(method => method?.id === 'cached_token')) return { state: 'out' }
    let team
    const learn = async () => {
      const said = (await question('authenticate', { methodId: 'cached_token' }))?.result?._meta?.team_id
      team = said === null || (typeof said === 'string' && said) ? said : undefined
    }
    while (!over.aborted && !receiver.any.aborted) {
      await learn()
      await sleep(againMs, null, { signal: AbortSignal.any([over, receiver.any]) }).catch(() => {})
    }
    child.stdin.end()
    await Promise.race([closed, sleep(CLOSES_MS)])
    const mark = markOf(receiver.heard, team, seal)
    return mark ? { state: 'in', mark } : { state: receiver.heard.length ? 'unnamed' : 'silent' }
  } finally {
    if (launched && !greeted && !grokLeaves()) {
      const { child, closed, stop } = launched
      child.stdin.end()
      const late = setTimeout(stop, lateMs)
      for (const held of [late, child, ...child.stdio]) held?.unref()
      void closed.finally(() => clearTimeout(late))
    } else launched?.stop()
    receiver.close()
    receiver.heard.length = 0
  }
}

export async function grokNamed({ command, scratch, seal, signal, answerMs, waitMs, limitMs = LIMIT_MS, againMs = AGAIN_MS, lateMs = LATE_MS, working = false }) {
  const { state, busy } = working ? { busy: 'run' } : await grokState({ command, scratch, signal, answerMs, waitMs })
  if (busy && busy !== 'run') return { state: isBusy(busy) ? 'busy' : 'unclear' }
  if (!busy && state !== 'signed_in') return { state: state === 'signed_out' ? 'out' : state === 'key' ? 'key' : 'unclear' }
  for (let looks = 0; looks < LOOKS && !signal?.aborted && !grokLeaves(); looks++) {
    const look = grokLook()
    if (!look && !working) return { state: 'elsewhere' }
    const [early, late] = RENEW_WITHIN_S
    const asks = renewS => ask({ command, scratch, seal, signal, limitMs, againMs, lateMs, renewS }).catch(() => ({ state: 'unclear' }))
    let said = await asks(early)
    if (said.state === 'out' && !signal?.aborted) said = await asks(late)
    if (grokLook() === look) return !said.mark ? said : look ? { ...said, look } : { state: 'elsewhere' }
  }
  return { state: 'unclear' }
}

export const grokAnswered = state => !UNANSWERED.includes(state)

export function watchGrok({ kept, named, onChanged, lookMs = LOOK_MS, laterMs = LATER_MS }) {
  const stopped = new AbortController()
  const { signal } = stopped
  void (async () => {
    let { look } = kept
    let next = lookMs
    while (!signal.aborted) {
      await sleep(next, null, { signal, ref: false }).catch(() => {})
      if (signal.aborted || grokLook() === look) continue
      const first = await named(signal)
      const now = first.mark || signal.aborted ? first : await named(signal)
      if (signal.aborted) return
      const answered = now.mark || [first, now].every(({ state }) => grokAnswered(state))
      next = answered ? lookMs : laterMs
      if (!answered) continue
      if (now.mark !== kept.mark) return onChanged(now)
      look = now.look
    }
  })()
  return () => stopped.abort()
}
