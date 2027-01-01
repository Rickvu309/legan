import { randomUUID, timingSafeEqual } from 'node:crypto'
import { request } from 'node:http'
import { StringDecoder } from 'node:string_decoder'
import { setTimeout as sleep } from 'node:timers/promises'
import { soundLimit } from './limits.mjs'
import { askLegan, keepAsking, saidOf } from './proxy-grant.mjs'
import { proxySwitch } from './proxy-switch.mjs'
import { packTree, patchInto } from './proxy-tree.mjs'
import { hiding } from './redact.mjs'
import { handingOver } from './hand-over.mjs'
import { LIMITS, PROTOCOL, PROXY_VERSION, ProxyFailure, TIMES, createWire, cut, lineTooLong, readJson, told } from './proxy-wire.mjs'
import { onTailnet, splitAddress, tailnetOf, tailscaleAddress } from './tailscale.mjs'
import { ANYWHERE, leganHere } from './command.mjs'

export { createProxyHost } from './proxy-host.mjs'

const ANSWER_MS = 90_000
const WORK_FOLDER = /^\/[^\p{Cc}"\\]{1,1000}\/legan-proxy-\w+\/work$/u

export function proxiedAgent({ api, proxy, signedIn, runLocal, address = tailscaleAddress, allowed = onTailnet, times = TIMES, onAway }) {
  return async options => {
    const { signal } = options
    const local = proxy.address === null
    const packed = local ? null : await packTree(options.cwd, options.base, LIMITS, options.secrets)
    const own = local ? null : await address()
    if (!local && !own) throw new ProxyFailure('proxy_unreachable', 'Tailscale isn’t running on the build computer, so it can’t reach the computer with the account. Start Tailscale there, then run it again.')
    const opened = await askLegan(() => api.grants.open({ grant: proxy.grant, address: own }), signal)
    return local ? alongside(options) : across(options, packed, own, opened)
  }

  async function alongside({ signal, ...options }) {
    const session = randomUUID()
    await askLegan(async () => api.grants.redeem({ grant: proxy.grant, session, address: null, ...saidOf(await signedIn()) }), signal)
    const over = new AbortController()
    const stop = keepAsking({ api, session, onEnd: failure => over.abort(failure), ...times })
    try {
      const ended = await runLocal({ ...options, signal: AbortSignal.any([signal, over.signal].filter(Boolean)) })
      if (over.signal.aborted) throw over.signal.reason
      return ended
    } catch (error) {
      throw over.signal.aborted ? over.signal.reason : error
    } finally {
      stop()
      void askLegan(() => api.grants.finish({ session })).catch(() => {})
    }
  }

  async function across({ model, prompt, cwd, signal, secrets = [], onLine, onStderr }, packed, own, { proof, address: target, computer }) {
    const at = splitAddress(target)
    if (!at || !allowed(at.host)) throw new ProxyFailure('proxy_unreachable', `Legan has no Tailscale address for ${computer}.`)
    const { socket, head } = await connect({ at, own, proof, computer, grant: proxy.grant, signal, secrets, connectMs: times.connectMs })
    const wire = createWire(socket, times)
    const hand = handingOver({ wire, signal, onAway, handMs: times.handMs })
    let stderr = ''
    return hand.during(talk)

    async function talk() {
      const patch = await patchInto(cwd, packed.tree, LIMITS, secrets)
      let sending = null
      try {
        sending = send().then(() => null, error => { if (!(error.reason === 'proxy_cut')) { wire.destroy(); throw error } })
        sending.catch(() => {})
        const ended = await receive(patch)
        await sending
        await patch.apply(hand.over)
        return { ...ended, stderr }
      } catch (error) {
        wire.destroy()
        if (error.reason === 'proxy_cut') await sending
        throw error
      } finally {
        wire.end()
        await patch.drop()
      }
    }

    async function send() {
      await wire.put('settings', { model: model ?? null, tree: packed.tree, ...(onAway && { handsOver: true }) })
      await wire.putAll('prompt', [prompt])
      await wire.putAll('pack', packed.chunks)
      await wire.put('sent')
    }

    async function receive(patch) {
      const text = new StringDecoder('utf8')
      let dir = null
      let line = []
      let length = 0
      const pass = line => { if (!hand.stopped()) onLine?.(dir ? line.replaceAll(dir, cwd) : line) }
      for await (const { type, payload } of wire.frames(head)) {
        if (type === 'ready') {
          const { dir: named, handsOver } = readJson(payload)
          hand.ready(handsOver === true)
          dir = typeof named === 'string' && WORK_FOLDER.test(named) ? named : null
        }
        else if (type === 'out') {
          const [first, ...more] = text.write(payload).split('\n')
          line.push(first)
          length += first.length
          for (const next of more) {
            pass(line.join(''))
            line = [next]
            length = next.length
          }
          if (length > LIMITS.line) throw lineTooLong()
        } else if (type === 'err') {
          const chunk = payload.toString('utf8')
          stderr = hiding(wire, secrets).tail(chunk, 2000)
          if (!hand.stopped()) onStderr?.(chunk)
        } else if (type === 'patch') await patch.write(payload)
        else if (type === 'closed') {
          const rest = line.join('') + text.end()
          if (rest) pass(rest)
          const { code, signal: by, limit, stopped } = readJson(payload)
          return { code: Number.isInteger(code) ? code : null, signal: typeof by === 'string' ? by : null, limit: soundLimit(limit), stopped: stopped === true }
        } else if (type === 'failed') {
          throw told(readJson(payload), 'proxy_cut', 'The run ended on the computer with the account.', secrets)
        } else throw cut('The computer with the account sent something out of order.')
      }
      throw cut()
    }
  }
}

const same = (a, b) => {
  const [x, y] = [Buffer.from(String(a ?? '')), Buffer.from(String(b ?? ''))]
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y)
}

export function connect({ at, own, proof, computer, grant, signal, secrets, connectMs, path = '/run' }) {
  return new Promise((ok, no) => {
    const unreachable = () => new ProxyFailure('proxy_unreachable', `${computer} didn’t answer over Tailscale. Check that it is on and that Tailscale is running there, then run it again.`)
    const req = request({
      host: at.host, port: at.port, localAddress: own, agent: false, signal, path, method: 'GET',
      headers: { connection: 'Upgrade', upgrade: PROTOCOL, 'x-legan-proxy': String(PROXY_VERSION), authorization: `Bearer ${grant}` },
    })
    const reached = setTimeout(() => req.destroy(unreachable()), connectMs)
    const answered = setTimeout(() => req.destroy(unreachable()), ANSWER_MS)
    const done = act => (...values) => {
      clearTimeout(reached)
      clearTimeout(answered)
      act(...values)
    }
    req.once('socket', socket => socket.once('connect', () => clearTimeout(reached)))
    req.on('error', done(error => {
      if (signal?.aborted) no(signal.reason)
      else if (error instanceof ProxyFailure) no(error)
      else if (error.code === 'ECONNREFUSED') no(new ProxyFailure('proxy_unreachable', `Legan isn’t running on ${computer}, or its proxy has just been turned off. Run ${ANYWHERE} start there, check it with ${ANYWHERE} proxy status, then run it again.`))
      else if (error.code === 'ECONNRESET') no(cut(`${computer} closed the connection before the run started.`))
      else no(unreachable())
    }))
    req.once('response', done(async res => {
      let body = ''
      try {
        for await (const chunk of res) if ((body += chunk).length > 10_000) break
      } catch {}
      no(told(readJson(Buffer.from(body)), 'proxy_version', `Something other than Legan’s proxy answered on ${computer}. Update the runner there.`, secrets))
    }))
    req.once('upgrade', done((res, socket, head) => {
      if (same(res.headers['x-legan-proof'], proof)) return ok({ socket, head })
      socket.destroy()
      no(new ProxyFailure('grant_refused', `What answered at the address of ${computer} couldn’t prove that it is that computer, so nothing was sent.`))
    }))
    req.end()
  })
}

export async function proxyCommand(home, [action], print, { address, waitMs = 15_000 } = {}) {
  const turned = proxySwitch(home)
  const config = home.readConfig()
  const paired = !!config?.token
  address ??= paired ? tailnetOf(config.server).address : tailscaleAddress
  if (action === 'off') {
    turned.turn(false)
    for (const end = performance.now() + waitMs; turned.listening() && performance.now() < end;) await sleep(100)
    print(turned.listening()
      ? `The proxy takes no new runs, but one that was using an account on this computer is still ending. Check it with: ${leganHere()} proxy status`
      : 'The proxy is off. Your other computers can’t use the accounts on this one or get the code of its builds, and any run that was using them has ended.')
    return turned.listening() ? 1 : 0
  }
  if (action === 'on') {
    if (!paired) {
      print(`This computer is not connected to Legan yet. Copy a command from Legan (Router) and run it, then run ${leganHere()} proxy on.`)
      return 1
    }
    if (!await address()) {
      print(`The proxy needs Tailscale, and Tailscale isn’t running or signed in on this computer. Start it, then run ${leganHere()} proxy on again. The proxy stays off.`)
      return 1
    }
    turned.turn(true)
    for (const end = performance.now() + waitMs; !turned.listening() && performance.now() < end;) await sleep(250)
    print(turned.listening()
      ? `The proxy is on at ${turned.listening()}. Only your own computers can use it, and only for a run that Legan allowed. They can use the accounts here and get the code of its builds, finished or not. Your sign-ins aren’t copied to them.`
      : `The proxy is turned on. It starts with the runner, which isn’t running now. Start it with: ${leganHere()} start`)
    return 0
  }
  if (action === 'status') {
    const listening = turned.listening()
    if (!turned.on() && listening) print('The proxy is turning off. A run that was using an account on this computer is still ending.')
    else if (!turned.on()) print(`The proxy is off. To let your other computers use the accounts on this one and get the code of its builds, run: ${leganHere()} proxy on`)
    else if (listening) print(`The proxy is on at ${listening}.`)
    else if (!await address()) print('The proxy is turned on, but it is waiting for Tailscale, which isn’t running or signed in on this computer.')
    else print(`The proxy is turned on, but the runner isn’t running. Start it with: ${leganHere()} start`)
    return turned.on() && !listening ? 1 : 0
  }
  print(`Usage: ${leganHere()} proxy on|off|status`)
  return 64
}
