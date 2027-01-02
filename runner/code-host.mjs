import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { packCommit } from './code.mjs'
import { holdsCommit } from './unfinished.mjs'
import { askLegan } from './proxy-grant.mjs'
import { LIMITS, ProxyFailure, createWire, cut } from './proxy-wire.mjs'

export const CODE_PATH = '/code'
const MOST_AT_ONCE = 2
export const LONGEST_MS = 30 * 60_000

const gone = () => new ProxyFailure('commit_gone', 'The commit of this build is no longer on the computer that made it.')
const unread = () => new ProxyFailure('repo_missing', 'The repository isn’t added on the computer with the code, or Git couldn’t read its folder there.')

export function createCodeHost({ home, api, log, times, turned, door, refuse, accept, hangUp, listening, limits = LIMITS, longestMs = LONGEST_MS, gitMs }) {
  const sending = new Map()

  const full = () => sending.size >= MOST_AT_ONCE
  const busy = socket => [socket, 503, 'proxy_busy', 'The computer with the code is already sending code to other computers.']

  async function welcome({ socket, head, from, grant }) {
    if (full()) return refuse(...busy(socket))
    const session = randomUUID()
    const caller = hangUp(socket)
    let granted = null
    door.asks(from, 1)
    try {
      granted = await askLegan(() => api.code.redeem({ grant, session, address: from }), caller.signal, true)
    } catch (error) {
      if (error.reason === 'grant_refused' && !error.unheard) door.missed(from)
      log(`proxy: refused to send code (${error.reason ?? 'error'}): ${error.message}`)
      if (error.unheard || !error.reason) return refuse(socket, 403, 'legan_unreachable_there', 'The computer with the code couldn’t reach Legan to check the permission.')
      return refuse(socket, 403, error.reason, error.message)
    } finally {
      door.asks(from, -1)
      caller.off()
    }
    if (!listening() || socket.destroyed || caller.signal.aborted) return socket.destroy()
    if (!turned.on()) return refuse(socket, 403, 'proxy_off', 'The proxy was turned off on the computer with the code.')
    if (full()) return refuse(...busy(socket))
    accept(socket, granted.proof)
    const over = new AbortController()
    const done = send(granted, createWire(socket, times), head, over)
    sending.set(over, done)
    await done.finally(() => sending.delete(over))
  }

  async function send({ repository, commit }, wire, head, over) {
    const stop = failure => over.abort(failure)
    const tooLong = setTimeout(() => stop(new ProxyFailure('timed_out', 'Sending the code took too long.')), longestMs)
    const stopped = new Promise((_, no) => {
      if (over.signal.aborted) no(over.signal.reason)
      over.signal.addEventListener('abort', () => no(over.signal.reason), { once: true })
    })
    const work = pass()
    const heard = listen()
    for (const one of [stopped, work, heard]) one.catch(() => {})
    try {
      await Promise.race([work, heard, stopped])
      wire.end()
      await Promise.race([heard, stopped]).catch(() => {})
      log('proxy: sent the code of a build to another computer.')
    } catch (error) {
      const known = error instanceof ProxyFailure
      log(`proxy: couldn’t send the code of a build (${known ? error.reason : 'error'}): ${error.message}`)
      stop(error)
      await Promise.race([wire.put('failed', { reason: known ? error.reason : 'proxy_cut', message: known ? error.message : 'The code couldn’t be read on the computer that has it. The log of its runner says why.' }).catch(() => {}), sleep(times.pingMs)])
    } finally {
      clearTimeout(tooLong)
      wire.end()
      setTimeout(() => wire.destroy(), times.pingMs).unref()
      await work.catch(() => {})
    }

    async function pass() {
      const { signal } = over
      const repo = home.readRepos().find(({ key }) => key === repository)
      const holds = repo ? await holdsCommit(repo.path, commit, { signal }) : null
      if (!holds) throw holds === null ? unread() : gone()
      const { raw, chunks } = await packCommit(repo.path, commit, { limits, secrets: home.secrets(), signal, gitMs })
      await wire.put('settings', raw)
      await wire.putAll('pack', chunks)
      await wire.put('sent')
    }

    async function listen() {
      const { value } = await wire.frames(head).next()
      throw cut(`The other computer sent something out of order (${value.type}).`)
    }
  }

  return {
    welcome,
    working: () => sending.size,
    async stop(why) {
      await Promise.all([...sending].map(([over, done]) => {
        over.abort(why)
        return done
      }))
    },
  }
}
