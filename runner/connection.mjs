import { createHmac } from 'node:crypto'
import { request } from 'node:http'
import { isIP } from 'node:net'
import { brokenRule } from './hub-callers.mjs'
import { hubUse } from './hub-join.mjs'
import { readJson } from './proxy-wire.mjs'
import { plainAddress, splitAddress } from './tailscale.mjs'

const TIMES = { connectMs: 4000, answerMs: 8000 }
const MAX_ANSWER = 512
const WORD = /^[A-Za-z0-9_-]{43}$/
const HUB_PATH = '/legan-check'
const HUB_KNOWS_ME = 'The hub doesn’t answer this address.'

export const markOf = (ticket, address) => createHmac('sha256', ticket).update(plainAddress(address)).digest('hex')

function call({ at, own, path, secret, connectMs, answerMs }) {
  return new Promise(ok => {
    let from = null
    let timer = setTimeout(() => end({ failed: 'silent' }), connectMs)
    const req = request({ host: at.host, port: at.port, ...(isIP(own) === isIP(at.host) && { localAddress: own }), agent: false, maxHeaderSize: 4096, path, headers: { connection: 'close', authorization: `Bearer ${secret}` } })
    function end(found) {
      clearTimeout(timer)
      ok({ ...found, from })
      req.destroy()
    }
    req.once('socket', socket => socket.once('connect', () => {
      from = socket.localAddress
      clearTimeout(timer)
      timer = setTimeout(() => end({ failed: 'mute' }), answerMs)
    }))
    req.on('error', ({ code }) => {
      if (from === null) end({ failed: code === 'ECONNREFUSED' ? 'refused' : 'silent' })
      else end(String(code).startsWith('HPE_') ? { status: null, body: '' } : { failed: 'mute' })
    })
    req.once('upgrade', (res, socket) => {
      socket.destroy()
      end({ status: res.statusCode, body: '' })
    })
    req.once('response', async res => {
      const pieces = []
      let size = 0
      try {
        for await (const piece of res) {
          pieces.push(piece)
          size += piece.length
          if (size > MAX_ANSWER) break
        }
      } catch {}
      end({ status: res.statusCode, body: size > MAX_ANSWER ? null : Buffer.concat(pieces).toString('utf8') })
    })
    req.end()
  })
}

export function createConnections({ home, network, api, times }) {
  const running = new Set()
  const { connectMs, answerMs } = { ...TIMES, ...times }

  async function ask(address, path, secret) {
    const at = splitAddress(address)
    const own = at && network.allowed(at.host) ? await network.address() : null
    if (!own) return { result: 'unreachable' }
    const found = await call({ at, own, path, secret, connectMs, answerMs })
    if (found.failed === 'refused') return { result: 'refused' }
    if (found.failed === 'mute') return { result: 'unsure' }
    if (found.failed === 'silent') return { result: await network.ping(at.host) ? 'blocked' : 'unreachable' }
    return found
  }

  async function toAccounts({ address, ticket }) {
    const { result, body, from } = await ask(address, '/check', ticket)
    if (result) return { result }
    const { word, reason } = readJson(body ?? '')
    if (typeof word === 'string' && WORD.test(word)) return { result: 'answered', word, mark: markOf(ticket, from) }
    return { result: { proxy_off: 'refused', proxy_busy: 'unsure' }[reason] ?? 'stranger' }
  }

  async function toHub({ join }) {
    const use = hubUse(home).read()
    if (!use || use.join !== join) return { result: 'key' }
    const host = splitAddress(use.address)?.host
    let who
    try {
      who = host && network.allowed(host) ? await network.whois(host) : null
    } catch {}
    if (!who) return { result: 'unreachable' }
    if (brokenRule(who, host, use.device)) return { result: 'stranger' }
    const { result, status, body } = await ask(use.address, HUB_PATH, use.key)
    if (result) return { result }
    if (status === 401 && body === '') return { result: 'key' }
    const message = readJson(body ?? '').error?.message
    if (status === 404 && message === HUB_KNOWS_ME) return { result: 'reachable' }
    return { result: [429, 503].includes(status) && (body === '' || typeof message === 'string') ? 'unsure' : 'stranger' }
  }

  return {
    checking: () => [...running],
    async check({ check }) {
      if (running.has(check)) return
      running.add(check)
      try {
        const started = await api.connections.start({ check })
        await api.connections.answer({ check, ...await (started.way === 'hub' ? toHub(started) : toAccounts(started)) })
      } finally {
        running.delete(check)
      }
    },
  }
}
