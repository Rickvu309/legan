import { randomBytes, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { ASKS_LITTLE, GROK_GREETING, LAST_MS, REST_MS, SLOW_MS, grokCheckEnv, grokEmptyFolder, grokIsOld, grokLeaves, grokLook, grokProgram, grokState, grokTraces, grokUse } from './grok-account.mjs'
import { isBusy, layIn } from './in-use.mjs'
import { startKept } from './launch.mjs'

const LIMIT_MS = 30_000
const AGAIN_MS = 600
const LOOK_MS = 1000
const CLOSES_MS = 3000
const LOOKS = 3
const LATER_MS = 15_000
const GIVE_UP_MS = 2 * 60_000
const HELD_MS = [5, 10].map(minutes => minutes * 60_000)
const UNANSWERED = ['unclear', 'busy', 'silent', 'outdated']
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
  const wanted = Buffer.from(secret)
  const knows = given => {
    const bytes = Buffer.from(given ?? '')
    return bytes.length === wanted.length && timingSafeEqual(bytes, wanted)
  }
  const server = createServer((req, res) => {
    req.on('error', () => {})
    res.on('error', () => {})
    const answer = status => res.writeHead(status, { 'content-type': 'application/x-protobuf', ...(status !== 200 && { connection: 'close' }) }).end()
    if (req.method !== 'POST' || req.url !== '/v1/logs' || !knows(req.headers[SECRET])) { req.resume(); return answer(404) }
    const parts = []
    let bytes = 0
    req.on('data', part => {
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
  return { heard, any: waiting.signal, secret, address: `http://${HERE}:${server.address().port}`, close: () => { server.closeAllConnections(); server.close() }, unref: () => server.unref() }
}

function streamEnv({ address, secret }, scratch) {
  const own = grokCheckEnv(scratch)
  const past = [own.no_proxy || own.NO_PROXY, HERE].filter(Boolean).join(',')
  return {
    ...own, ...ASKS_LITTLE, ...GATES, NO_PROXY: past, no_proxy: past,
    GROK_EXTERNAL_OTEL: '1', OTEL_LOGS_EXPORTER: 'otlp', OTEL_METRICS_EXPORTER: 'none', OTEL_TRACES_EXPORTER: 'none',
    OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf', OTEL_EXPORTER_OTLP_ENDPOINT: address, OTEL_EXPORTER_OTLP_HEADERS: `${SECRET}=${secret}`, OTEL_BLRP_SCHEDULE_DELAY: '100',
  }
}

const plain = said => typeof said === 'boolean' ? said : null

function markOf(heard, team, seal) {
  if (!heard.length || team === undefined) return null
  const [first] = heard
  if (heard.some(one => !one?.user || one.user !== first.user || one.team !== team || (one.method !== undefined && one.method !== 'cached_token'))) return null
  return heard.some(({ method }) => method === 'cached_token') ? seal(JSON.stringify(['grok', first.user, team])) : null
}

async function ask({ command, scratch, seal, signal, limitMs, againMs, lastMs, slowMs, restMs, closesMs }) {
  const cwd = grokEmptyFolder(scratch)
  const receiver = await listen()
  const over = AbortSignal.any([AbortSignal.timeout(limitMs), signal])
  let launched = null
  let answered = Promise.resolve()
  let restsUntil = 0
  let began = 0
  let closing = null
  const closes = () => closing ??= (async () => {
    const { child, closed } = launched
    await Promise.race([answered, closed, sleep(restMs, null, { ref: false })])
    await Promise.race([closed, sleep(Math.max(0, restsUntil - performance.now()), null, { ref: false })])
    child.stdin.end()
  })()
  try {
    const program = grokLeaves() ? null : grokProgram(command)
    launched = program && startKept(program.file, [...program.prefix, 'agent', 'stdio'], { onKept: () => { began = performance.now() }, cwd, env: streamEnv(receiver, scratch), use: grokUse('ask', limitMs), clears: grokTraces(scratch) })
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
      const asked = performance.now()
      const answer = new Promise(ok => answers.set(mine, said => {
        const now = performance.now()
        if (now - Math.max(asked, began) > slowMs) restsUntil ||= now + restMs
        ok(said)
      }))
      answered = answer
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: mine, method, params })}\n`)
      return Promise.race([answer, ends])
    }
    const methods = over.aborted ? null : (await question('initialize', GROK_GREETING))?.result?.authMethods
    if (busy) return { state: isBusy(busy) ? 'busy' : 'unclear' }
    if (!Array.isArray(methods)) return { state: 'unclear' }
    if (!methods.some(method => method?.id === 'cached_token')) return { state: 'out' }
    let team
    let stands = null
    const person = () => !stands || (stands.team === false && stands.organisation === false)
    const learn = async () => {
      const { _meta: about } = (await question('authenticate', { methodId: 'cached_token' }))?.result ?? {}
      const said = about?.team_id
      stands = about ? { team: plain(about.is_team_principal), organisation: plain(about.is_organization_principal), named: typeof said === 'string' && !!said } : null
      team = said === null || (typeof said === 'string' && said) ? said : undefined
    }
    while (person() && !over.aborted && !receiver.any.aborted) {
      await learn()
      if (person()) await sleep(againMs, null, { signal: AbortSignal.any([over, receiver.any]) }).catch(() => {})
    }
    const givenUp = over.aborted ? null : once(over, 'abort').catch(() => {})
    await Promise.race([closes(), Promise.resolve(givenUp).then(() => sleep(closesMs, null, { ref: false }))])
    const end = await Promise.race([closed, sleep(closesMs, null, { ref: false })])
    if (end?.lay?.length || layIn(grokTraces(scratch)).length) return { state: 'rules' }
    if (!Number.isFinite(end?.ms)) return { state: 'unclear' }
    if (!person()) return { state: stands.team || stands.organisation ? 'team' : 'unsaid', stands }
    const mark = markOf(receiver.heard, team, seal)
    return mark ? { state: 'in', mark } : { state: receiver.heard.length ? 'unnamed' : 'silent' }
  } finally {
    const forget = () => { receiver.close(); receiver.heard.length = 0 }
    if (!launched) forget()
    else {
      const { child, closed, stop } = launched
      const last = setTimeout(stop, lastMs)
      for (const held of [last, child, ...child.stdio]) held?.unref()
      receiver.unref()
      void closes()
      void closed.finally(() => { clearTimeout(last); forget() })
    }
  }
}

export async function grokNamed({ command, scratch, seal, signal = new AbortController().signal, answerMs, waitMs, limitMs = LIMIT_MS, againMs = AGAIN_MS, lastMs = LAST_MS, slowMs = SLOW_MS, restMs = REST_MS, closesMs = CLOSES_MS, working = false }) {
  const old = await grokIsOld(command, scratch, signal)
  if (old !== false) return { state: old ? 'outdated' : 'unclear' }
  const known = kind => grokState({ command, scratch, signal, answerMs, waitMs, kind })
  const alone = working ? null : await known('check')
  const { state, busy } = !alone || alone.busy === 'run' ? await known('ask') : alone
  if (busy) return { state: isBusy(busy) ? 'busy' : 'unclear' }
  if (state === 'rules') return { state }
  if (state !== 'signed_in') return { state: state === 'signed_out' ? 'out' : state === 'key' ? 'key' : 'unclear' }
  for (let looks = 0; looks < LOOKS && !signal.aborted && !grokLeaves(); looks++) {
    const look = grokLook()
    if (!look && !working) return { state: 'elsewhere' }
    const said = await ask({ command, scratch, seal, signal, limitMs, againMs, lastMs, slowMs, restMs, closesMs }).catch(() => ({ state: 'unclear' }))
    if (grokLook() === look) return !said.mark ? said : look ? { ...said, look } : { state: 'elsewhere' }
  }
  return { state: 'unclear' }
}

export const grokAnswered = state => !UNANSWERED.includes(state)

export function watchGrok({ kept, named, onChanged, lookMs = LOOK_MS, laterMs = LATER_MS, giveUpMs = GIVE_UP_MS, heldMs = HELD_MS }) {
  const stopped = new AbortController()
  const { signal } = stopped
  let { look } = kept
  let since = null
  let holds = false
  const passed = () => performance.now() - since
  const late = () => passed() >= (holds ? heldMs.at(-1) : giveUpMs)
  const next = () => passed() < giveUpMs ? Math.min(laterMs, giveUpMs - passed()) : late() ? 0 : Math.max(0, (heldMs.find(ms => ms > passed()) ?? 0) - passed())
  const watch = async () => {
    while (!signal.aborted) {
      await sleep(since === null ? lookMs : next(), null, { signal, ref: false }).catch(() => {})
      if (signal.aborted) return
      if (grokLook() === look) { since = null; continue }
      since ??= performance.now()
      const cut = new AbortController()
      const over = AbortSignal.any([signal, cut.signal])
      const timer = setTimeout(() => { if (!holds) cut.abort() }, Math.ceil(Math.max(0, giveUpMs - passed())))
      const first = await named(over)
      const now = first.mark || over.aborted ? first : await named(over)
      clearTimeout(timer)
      if (signal.aborted) return
      if (now.mark === kept.mark) { look = now.look; since = null; continue }
      if (!now.mark && (cut.signal.aborted || late())) return onChanged({ state: 'unanswered' })
      if (now.mark || [first, now].every(({ state }) => grokAnswered(state))) return onChanged(now)
    }
  }
  void watch().finally(() => stopped.abort())
  const doubts = () => !signal.aborted && grokLook() !== look
  return { stop: () => stopped.abort(), hold: () => { holds = true }, same: () => grokLook() === look, doubts, delays: () => doubts() && (since === null || passed() < giveUpMs) }
}
