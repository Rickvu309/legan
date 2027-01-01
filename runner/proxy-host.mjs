import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { createServer } from 'node:http'
import { basename, dirname, join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { setTimeout as sleep } from 'node:timers/promises'
import { keyDiffers, limitNow, signInRefused } from './accounts.mjs'
import { AGENTS } from './agents.mjs'
import { Refused, Revoked } from './api.mjs'
import { CODE_PATH, createCodeHost } from './code-host.mjs'
import { markOf } from './connection.mjs'
import { endLeft } from './family.mjs'
import { createEnding } from './limits.mjs'
import { startAgent, validModel } from './proxy-agent.mjs'
import { askLegan, failureOf, keepAsking, saidOf } from './proxy-grant.mjs'
import { hiddenText, lineHider } from './proxy-hide.mjs'
import { proxySwitch } from './proxy-switch.mjs'
import { dropLeftChecks } from './lent-check.mjs'
import { tempForRuns } from './reach.mjs'
import { isTree, receiveTree } from './proxy-tree.mjs'
import { removeReal } from './real-files.mjs'
import { LIMITS, PROTOCOL, PROXY_VERSION, ProxyFailure, TIMES, createWire, cut, lineTooLong, plain, readJson } from './proxy-wire.mjs'
import { onTailnet, plainAddress, tailscaleAddress, withPort } from './tailscale.mjs'
import { ANYWHERE } from './command.mjs'

export const PROXY_PORT = 47810
const PREFIX = 'legan-proxy-'

function tempBeside(dir) {
  if (process.platform !== 'darwin') return null
  const temp = join(dir, 'tmp')
  mkdirSync(temp, { mode: 0o700 })
  return temp
}
const GRANT = /^Bearer (lgg_[A-Za-z0-9_-]{43})$/
const TICKET = /^Bearer (lgc_[A-Za-z0-9_-]{43})$/
const MAX_CONNECTIONS = 32
const MAX_ASKING = 8
const MAX_ASKING_EACH = 2
const MAX_CONNECTIONS_EACH = 8
const CHECK_MS = 2000
const VOUCH_MS = 7000
const SESSION_MS = 3 * 60 * 60_000
const MAX_TRIES = 10
const TRIES_MS = 10 * 60_000

const TURNED_OFF = `The proxy was turned off on the computer with the account. Run ${ANYWHERE} proxy on there, then run the work order again.`

const bad = message => new ProxyFailure('proxy_cut', message)

function count(map, key, by) {
  const next = (map.get(key) ?? 0) + by
  if (next > 0) map.set(key, next)
  else map.delete(key)
}

function doorCount() {
  const tries = new Map()
  const asking = new Map()
  return {
    tooManyTries(from) {
      const since = performance.now() - TRIES_MS
      for (const [who, at] of tries) if (at.every(t => t <= since)) tries.delete(who)
      return (tries.get(from) ?? []).filter(t => t > since).length >= MAX_TRIES
    },
    missed: from => void tries.set(from, [...(tries.get(from) ?? []), performance.now()].slice(-MAX_TRIES)),
    askingTooMuch: from => [...asking.values()].reduce((sum, n) => sum + n, 0) >= MAX_ASKING || (asking.get(from) ?? 0) >= MAX_ASKING_EACH,
    asks: (from, by) => count(asking, from, by),
  }
}

export function createProxyHost({
  home, api, signedIn, commands, log: write = () => {}, onChange = () => {}, onEnded = () => {}, hears = () => () => {},
  address: findAddress = tailscaleAddress, allowed = onTailnet, port = PROXY_PORT, maxSessions = 4, tickMs = 10_000, switchMs = 500, killGraceMs = 3000, times = TIMES, scratch = tempForRuns(), sessionMs = SESSION_MS, vouchMs = VOUCH_MS, codeMs, gitMs,
}) {
  const log = line => write(plain(line, 2000, home.secrets()))
  const turned = proxySwitch(home)
  const records = join(home.home, 'proxy-sessions')
  const sessions = new Map()
  const builds = doorCount()
  const checks = doorCount()
  const connected = new Map()
  let server = null
  let bound = null
  let said = ''
  let timer = null
  let watching = null
  let joining = 0
  let ticking = null
  let closing = null
  let closed = false

  const code = createCodeHost({ home, api, log, times, turned, door: builds, refuse, accept: (socket, proof) => accept(socket, proof), hangUp, listening: () => !closed && !!server, longestMs: codeMs, gitMs })

  const say = line => {
    if (line !== said) log(line)
    said = line
  }

  function refuse(socket, status, reason, message) {
    const body = JSON.stringify({ reason, message, version: PROXY_VERSION })
    socket.end(`HTTP/1.1 ${status} Refused\r\ncontent-type: application/json\r\ncontent-length: ${Buffer.byteLength(body)}\r\nconnection: close\r\n\r\n${body}`, () => socket.destroy())
    setTimeout(() => socket.destroy(), CHECK_MS).unref()
  }

  function hangUp(socket) {
    const left = new AbortController()
    const leave = () => left.abort()
    const look = () => { if (socket.readableLength) leave(); else socket.read(0) }
    socket.once('end', leave).once('close', leave).on('readable', look)
    return { signal: left.signal, off: () => socket.off('end', leave).off('close', leave).off('readable', look) }
  }

  async function vouch(req, res) {
    const say = (status, body) => {
      const text = body ? JSON.stringify(body) : ''
      res.writeHead(status, { connection: 'close', 'content-length': Buffer.byteLength(text), ...(body && { 'content-type': 'application/json' }) }).end(text)
    }
    const from = plainAddress(req.socket.remoteAddress)
    if (req.method !== 'GET' || req.url !== '/check' || req.headers.origin !== undefined) return say(404)
    if (!turned.on()) return say(403, { reason: 'proxy_off' })
    if (checks.tooManyTries(from)) return say(429, { reason: 'proxy_busy' })
    const ticket = TICKET.exec(req.headers.authorization ?? '')?.[1]
    if (!ticket) {
      checks.missed(from)
      return say(401, { reason: 'grant_refused' })
    }
    if (checks.askingTooMuch(from)) return say(503, { reason: 'proxy_busy' })
    say(...await Promise.race([redeemed(ticket, from), sleep(vouchMs, [503, { reason: 'proxy_busy' }], { ref: false })]))
  }

  async function redeemed(ticket, from) {
    checks.asks(from, 1)
    try {
      const { word } = await api.connections.redeem({ ticket, mark: markOf(ticket, from) })
      return [200, { word }]
    } catch (error) {
      log(`proxy: refused a check of the connection: ${error.message}`)
      if (!(error instanceof Refused)) return [503, { reason: 'proxy_busy' }]
      checks.missed(from)
      return [403, { reason: 'grant_refused' }]
    } finally {
      checks.asks(from, -1)
    }
  }

  function grantOf(req, socket, from) {
    if (req.headers.upgrade !== PROTOCOL || req.headers.origin !== undefined) return refuse(socket, 404, 'grant_refused', 'Nothing is here.')
    if (req.headers['x-legan-proxy'] !== String(PROXY_VERSION)) return refuse(socket, 426, 'proxy_version', 'The two computers run different versions of Legan’s runner. Update both, then run it again.')
    const grant = GRANT.exec(req.headers.authorization ?? '')?.[1]
    if (!grant) return refuse(socket, 401, 'grant_refused', 'This request has no permission from Legan.')
    if (!turned.on()) return refuse(socket, 403, 'proxy_off', TURNED_OFF)
    if (builds.tooManyTries(from)) return refuse(socket, 429, 'grant_refused', 'Too many requests without permission came from this computer. Wait ten minutes, then run it again.')
    if (builds.askingTooMuch(from)) return refuse(socket, 503, 'proxy_busy', 'The computer with the account is checking other requests. Run it again in a minute.')
    return grant
  }

  const accept = (socket, proof) => socket.write(`HTTP/1.1 101 Switching Protocols\r\nconnection: Upgrade\r\nupgrade: ${PROTOCOL}\r\nx-legan-proxy: ${PROXY_VERSION}\r\nx-legan-proof: ${proof}\r\n\r\n`)

  async function welcome(req, socket, head) {
    socket.on('error', () => {})
    const from = plainAddress(req.socket.remoteAddress)
    const grant = grantOf(req, socket, from)
    if (!grant) return
    if (req.url === CODE_PATH) return code.welcome({ socket, head, from, grant })
    const full = () => refuse(socket, 503, 'proxy_busy', `The computer with the account is already working on ${sessions.size === 1 ? 'a run' : `${sessions.size} runs`} for other computers. Run it again when one has finished.`)
    if (sessions.size >= maxSessions) return full()
    const session = randomUUID()
    const caller = hangUp(socket)
    builds.asks(from, 1)
    let allowedRun = null
    let here = []
    let welcomed = false
    try {
      await askLegan(() => api.grants.check({ grant, session, address: from }), caller.signal, true)
      joining++
      welcomed = true
      allowedRun = await askLegan(async () => {
        here = await signedIn(caller.signal)
        if (caller.signal.aborted) throw cut('The computer that asked didn’t wait until the run started.')
        return api.grants.redeem({ grant, session, address: from, ...saidOf(here) })
      }, caller.signal, true)
    } catch (error) {
      if (error.reason === 'grant_refused' && !error.unheard) builds.missed(from)
      log(`proxy: refused a request (${error.reason ?? 'error'}): ${error.message}`)
      return refuse(socket, 403, error.reason ?? 'grant_refused', error.reason ? error.message : 'The computer with the account couldn’t check this request.')
    } finally {
      builds.asks(from, -1)
      if (welcomed) joining--
      caller.off()
    }
    const gone = closed || !server || socket.destroyed || caller.signal.aborted
    const off = !turned.on()
    if (gone || off || sessions.size >= maxSessions) {
      if (gone) socket.destroy()
      else if (off) refuse(socket, 403, 'proxy_off', TURNED_OFF)
      else full()
      return api.grants.finish({ session }).catch(() => {})
    }
    accept(socket, allowedRun.proof)
    await serve({ session, agent: allowedRun.agent, signIn: here.find(s => s.agent === allowedRun.agent), socket, head })
  }

  function serve({ session, agent, signIn, socket, head }) {
    const wire = createWire(socket, times)
    const over = new AbortController()
    const stop = failure => over.abort(failure)
    const done = work().catch(error => log(`proxy: ${error.message}`))
    sessions.set(session, { stop, done })
    return done.finally(() => sessions.delete(session))

    async function work() {
      let dir = null
      let received = null
      let answering = null
      let heard = null
      let isStopped = false
      let takesFiles = false
      let allowed = null
      let endAgent = null
      let late = null
      const incoming = wire.frames(head)
      const record = join(records, `${session}.json`)
      const tooLong = setTimeout(() => stop(new ProxyFailure('timed_out', `The run took longer than ${Math.round(sessionMs / 3_600_000)} hours on the computer with the account, so it was ended there.`)), sessionMs)
      const stopAsking = keepAsking({ api, session, onEnd: refusedBeat, lent: true, ...times })
      wire.gone.addEventListener('abort', () => stop(cut()), { once: true })
      log(`proxy: a run started with ${agent}.`)
      try {
        dir = realpathSync(await mkdtemp(join(scratch, PREFIX)))
        mkdirSync(records, { recursive: true, mode: 0o700 })
        writeFileSync(record, JSON.stringify({ dir }), { mode: 0o600 })
        received = await receiveTree(dir, { signal: over.signal, gitMs, secrets: home.secrets() })
        const { code, signal, limit, stopped } = await untilOver(take())
        await wire.put('closed', { code, signal, ...(limit && { limit }), ...(stopped && { stopped }) })
        log('proxy: the run finished.')
        stopAsking()
        wire.end()
        await untilOver(heard).catch(() => {})
      } catch (error) {
        const known = error instanceof ProxyFailure
        log(`proxy: the run ended (${known ? error.reason : 'error'}): ${error.cause?.message ?? error.message}`)
        stop(error)
        await Promise.race([wire.put('failed', { reason: known ? error.reason : 'proxy_cut', message: known ? error.message : 'The run failed on the computer with the account. The log of its runner says why.' }).catch(() => {}), sleep(times.pingMs)])
        wire.end()
      } finally {
        stop(cut())
        stopAsking()
        clearTimeout(tooLong)
        clearTimeout(late)
        setTimeout(() => wire.destroy(), times.pingMs).unref()
        await answering?.catch(() => {})
        await clear(dir, record)
        await askLegan(() => api.grants.finish({ session })).catch(() => {})
      }

      function untilOver(work) {
        return Promise.race([work, new Promise((_, no) => {
          if (over.signal.aborted) no(over.signal.reason)
          over.signal.addEventListener('abort', () => no(over.signal.reason), { once: true })
        })])
      }

      function mayHandOver() {
        return untilOver(askLegan(() => api.grants.handover({ session }), over.signal, true))
      }

      function endForStop() {
        if (isStopped) return
        isStopped = true
        stopAsking()
        late = setTimeout(() => stop(new ProxyFailure('timed_out', 'The files of the stopped build took too long to go back to the build computer.')), times.handMs)
        endAgent?.()
      }

      function refusedBeat(failure) {
        if (failure.reason !== 'grant_refused' || failure.unheard || !answering || !takesFiles) return stop(failure)
        endForStop()
        allowed = mayHandOver().catch(() => { throw failure })
        allowed.catch(stop)
      }

      async function take() {
        let settings = null
        let prompt = Buffer.alloc(0)
        let promptBytes = 0
        for (;;) {
          const { type, payload } = (await incoming.next()).value
          if ((type === 'prompt' || type === 'pack') && !payload.length) throw bad('The build computer sent an empty message.')
          if (type === 'settings' && !settings) {
            settings = readJson(payload)
            if (!validModel(settings.model ?? null)) throw bad('The run names a model that isn’t valid.')
            if (!isTree(settings.tree)) throw bad('The run names no copy of a repository.')
            takesFiles = settings.handsOver === true
          } else if (type === 'prompt' && settings) {
            if (promptBytes + payload.length > LIMITS.prompt) throw bad('The request is too long to send to another computer.')
            if (promptBytes + payload.length > prompt.length) prompt = Buffer.concat([prompt], Math.min(LIMITS.prompt, 2 * (promptBytes + payload.length)))
            promptBytes += payload.copy(prompt, promptBytes)
          } else if (type === 'pack' && settings) await received.write(payload, settings.tree.length === 64 ? 'sha256' : 'sha1')
          else if (type === 'sent' && settings && promptBytes) {
            answering = answer(settings, prompt.subarray(0, promptBytes))
            heard = listen()
            heard.catch(() => {})
            return Promise.race([heard, answering])
          }
          else throw bad('The build computer sent something out of order.')
        }
      }

      async function listen() {
        let { type } = (await incoming.next()).value
        if (type === 'stop') {
          endForStop()
          type = (await incoming.next()).value.type
        }
        throw bad(`The build computer sent something out of order (${type}).`)
      }

      async function answer({ model = null, tree }, prompt) {
        await received.checkout(tree)
        over.signal.throwIfAborted()
        await wire.put('ready', home.secrets().some(secret => received.work.includes(secret)) ? { handsOver: true } : { dir: received.work, handsOver: true })
        const { stop: end, exited, out, err } = await startAgent({
          agent, model, prompt, work: received.work, temp: tempBeside(dir), home, commands, signIn, signal: over.signal, stallMs: killGraceMs, graceMs: killGraceMs,
          onKept: kept => writeFileSync(record, JSON.stringify({ dir, ...kept }), { mode: 0o600 }),
        })
        over.signal.addEventListener('abort', end, { once: true })
        endAgent = end
        if (over.signal.aborted || isStopped) end()
        const ending = createEnding(hears(agent))
        const sent = Promise.all([wire.putAll('out', watched(out, { agent, method: signIn?.method, cwd: received.work, ending, stop })), wire.putAll('err', hiddenText(err, home.secrets))])
        sent.catch(stop)
        const { left, ...ended } = await exited
        await sent
        over.signal.throwIfAborted()
        if (left) throw new ProxyFailure('patch_refused', 'Something the agent started is still running on the computer with the account, so its changes were not read. Restart that computer, then build again.')
        let bytes = 0
        let hasAsked = false
        for await (const chunk of received.patch(tree, home.secrets())) {
          if (isStopped && !hasAsked) {
            await (allowed ?? mayHandOver())
            hasAsked = true
          }
          bytes += chunk.length
          if (bytes > LIMITS.patch) throw new ProxyFailure('patch_refused', 'The changes are too large to send back to the build computer.')
          await wire.putAll('patch', [chunk])
        }
        const limit = isStopped || ending.outcome?.type === 'done' || signInRefused(agent, ending.outcome?.error) ? null : await limitNow(agent, { command: commands[agent], home })
        if (isStopped) await mayHandOver()
        return { ...ended, limit, stopped: isStopped }
      }
    }
  }

  async function clear(dir, record) {
    try {
      if (dir) {
        await removeReal(dir)
      }
      rmSync(record, { force: true })
    } catch (error) {
      log(`proxy: couldn’t remove ${dir}, so it is tried again when the runner starts: ${error.message}`)
    }
  }

  async function* watched(output, { agent, method, cwd, ending, stop }) {
    const parse = AGENTS[agent].parser({ cwd, streams: [] })
    const text = new StringDecoder('utf8')
    const hider = lineHider()
    let pieces = []
    let length = 0
    for await (const chunk of output) {
      const [first, ...more] = text.write(chunk).split('\n')
      pieces.push(first)
      length += first.length
      if (length > LIMITS.line) return stop(lineTooLong())
      const lines = []
      for (const next of more) {
        lines.push(pieces.join(''))
        pieces = next ? [next] : []
        length = next.length
        if (length > LIMITS.line) return stop(lineTooLong())
      }
      if (!lines.length) continue
      const known = home.secrets()
      for (const line of lines) {
        const differs = keyDiffers(agent, method, line)
        if (differs) return stop(new ProxyFailure(differs.reason, differs.error))
      }
      yield `${lines.map(line => hider.line(line, known)).join('\n')}\n`
      for (const line of lines) parse(line).forEach(ending.take)
    }
    const tail = text.end()
    if (length + tail.length > LIMITS.line) return stop(lineTooLong())
    const rest = pieces.join('') + tail
    const last = [hider.rest(home.secrets()), rest && hider.line(rest, home.secrets())].filter(Boolean).join('\n')
    if (last) yield last
    const { outcome } = ending
    if (outcome) onEnded(agent, outcome.type === 'failed' ? outcome.error : null)
  }

  async function open(at) {
    const next = createServer({ maxHeaderSize: 8192, headersTimeout: 10_000, requestTimeout: 10_000, connectionsCheckingInterval: CHECK_MS }, (req, res) => void vouch(req, res))
    next.maxConnections = MAX_CONNECTIONS
    next.on('connection', socket => {
      const from = plainAddress(socket.remoteAddress)
      if (!allowed(from) || (connected.get(from) ?? 0) >= MAX_CONNECTIONS_EACH) return socket.destroy()
      count(connected, from, 1)
      socket.once('close', () => count(connected, from, -1))
    })
    next.on('upgrade', (req, socket, head) => {
      welcome(req, socket, head).catch(error => {
        log(`proxy: ${error.message}`)
        socket.destroy()
      })
    })
    next.on('clientError', (_, socket) => socket.destroy())
    const listenOn = chosen => new Promise((ok, no) => {
      next.once('error', no)
      next.listen({ host: at, port: chosen, exclusive: true }, () => { next.off('error', no); ok() })
    })
    await listenOn(port).catch(error => {
      if (error.code !== 'EADDRINUSE' || !port) throw error
      return listenOn(0)
    })
    next.on('error', error => log(`proxy: ${error.message}`))
    server = next
    bound = { host: at, port: next.address().port }
  }

  const reasonFrom = session => Promise.race([
    api.grants.beat({ session }).then(() => null, error => (error instanceof Refused || error instanceof Revoked ? failureOf(error, true) : null)),
    sleep(CHECK_MS, null, { ref: false }),
  ])

  async function shut(why) {
    const old = server
    server = null
    bound = null
    old?.close()
    await Promise.all([code.stop(why), ...[...sessions].map(async ([session, { stop, done }]) => {
      stop(await reasonFrom(session) ?? why)
      await done
    })])
    old?.closeAllConnections()
    turned.live(null)
  }

  async function tick() {
    if (closed) return
    const on = turned.on()
    const at = on ? await findAddress() : null
    if (closed || (at ?? null) === (bound?.host ?? null)) {
      if (on && !at) say('proxy: waiting for Tailscale. It isn’t running or signed in on this computer.')
      return
    }
    await shut(on ? cut('Tailscale on the computer with the account went down or changed its address.') : new ProxyFailure('proxy_off', TURNED_OFF))
    if (at && !closed) await open(at)
    if (bound) {
      turned.live({ pid: process.pid, address: withPort(bound.host, bound.port) })
      say(`proxy: on, at ${withPort(bound.host, bound.port)} on Tailscale only.`)
    } else say(on ? 'proxy: waiting for Tailscale. It isn’t running or signed in on this computer.' : 'proxy: off.')
    onChange()
  }

  const check = () => (ticking ??= tick().catch(error => say(`proxy: couldn’t start: ${error.message}`)).finally(() => { ticking = null }))

  async function sweep() {
    let names = []
    try { names = readdirSync(records).filter(name => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.json$/.test(name)) } catch {}
    for (const name of names) {
      const record = join(records, name)
      try {
        const left = JSON.parse(readFileSync(record, 'utf8'))
        await endLeft(left, killGraceMs)
        const ours = typeof left.dir === 'string' && basename(left.dir).startsWith(PREFIX) && dirname(left.dir) === realpathSync(scratch)
        await clear(ours ? left.dir : null, record)
      } catch (error) {
        log(`proxy: couldn’t clean up after an earlier run: ${error.message}`)
        rmSync(record, { force: true })
      }
    }
  }

  return {
    async start() {
      await sweep()
      await dropLeftChecks(home).catch(error => log(`proxy: couldn’t clean up after an earlier check: ${error.message}`))
      await check()
      timer = setInterval(check, tickMs)
      timer.unref()
      watching = setInterval(() => { if (bound && !turned.on()) check() }, switchMs)
      watching.unref()
    },
    check,
    reported: () => (bound ? { address: withPort(bound.host, bound.port), name: null } : null),
    working: () => sessions.size + joining + code.working(),
    doing: () => [[sessions.size + joining, 'using an account here from another computer'], [code.working(), 'sending the code of a build to another computer']].flatMap(([many, what]) => many ? [`${many} ${what}`] : []),
    close() {
      closed = true
      clearInterval(timer)
      clearInterval(watching)
      closing ??= Promise.resolve(ticking).then(() => shut(cut('The runner on the computer with the account was stopped.')))
      return closing
    },
  }
}
