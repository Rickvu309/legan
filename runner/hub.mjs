import { setTimeout as sleep } from 'node:timers/promises'
import { createCount } from './hub-count.mjs'
import { MODEL_PATH, TIMES, formOf, forward, newServer, readPrompt, refuse, routeOf, searchOf } from './hub-wire.mjs'
import { plain } from './proxy-wire.mjs'

export const LIMITS = { body: 50 * 1024 * 1024, each: 32, all: 64, ...TIMES }

function modelOf(body) {
  try {
    return JSON.parse(body)?.model ?? null
  } catch {
    return null
  }
}

function accountFor(accounts, { form, path }, body) {
  let model
  const named = () => model === undefined ? model = modelOf(body) : model
  const allows = ({ models }) => !models || path === '/v1/models' || models.includes(named())
  return accounts.find(account => account.on && account.form === form && allows(account))
}

const modelForAll = accounts => accounts.find(({ on, form }) => on && form === 'anthropic')?.models?.[0] ?? null

export function createDoor({ admit, accounts, limits, usage = null, log = () => {} }) {
  if (typeof admit !== 'function') throw new TypeError('A hub needs a check of who may call.')
  const { body: maxBody, all, connectMs, idleMs, lingerMs } = { ...LIMITS, ...limits }
  const running = new Set()
  let closing = null

  const server = newServer(welcome)

  async function welcome(req, res) {
    const form = formOf(req.headers)
    let admitted
    try {
      admitted = await admit(req)
      if (!admitted?.caller) {
        const busy = admitted?.reason === 'busy' && 'This computer has too many requests open at the hub. Try again when one has finished.'
        return await refuse(res, routeOf(req)?.form ?? form, admitted?.status ?? 503, busy, lingerMs)
      }
      const work = serve(req, res, admitted.caller)
      running.add(work)
      await work.finally(() => running.delete(work))
    } catch (error) {
      log(`hub: a request failed: ${plain(error.code ?? error.name)}`)
      if (res.headersSent) res.destroy()
      else await refuse(res, form, 503, null, lingerMs)
    } finally {
      admitted?.done?.()
    }
  }

  async function serve(req, res, caller) {
    const start = new Date()
    const route = routeOf(req)
    const form = route?.form ?? formOf(req.headers)
    const say = (label, { status, outcome }) => log(`hub: ${plain(caller.name, 80)}, ${plain(label, 80)}, ${form}: ${status} ${outcome}`)
    const no = async (status, message) => {
      say('no account', { status, outcome: 'refused' })
      await refuse(res, form, status, message, lingerMs)
    }
    if (closing) return no(503, 'The hub is stopping. Try again in a minute.')
    if (running.size >= all) return no(503, 'The hub is answering as many requests as it can. Try again when one has finished.')
    if (req.method === 'GET' && req.url === MODEL_PATH) {
      const body = JSON.stringify({ model: modelForAll(accounts()) })
      return void res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }).end(body)
    }
    if (!route) return no(404, 'The hub doesn’t answer this address.')
    const prompt = await readPrompt(req, res, maxBody, idleMs)
    if (prompt.status === 499) return say('no account', { status: 499, outcome: 'left' })
    if (prompt.status) return no(prompt.status, prompt.message)
    const account = accountFor(accounts(), route, prompt.body)
    if (!account) return no(403, `No account on the hub answers this request. Add or switch on one for ${form === 'anthropic' ? 'Anthropic’s' : 'OpenAI’s Responses'} form and this model on the hub.`)
    const count = usage && createCount(route, { key: account.key, headers: req.headers })
    const ended = await forward({ req, res, prompt, route, search: searchOf(req.url), account, connectMs, count })
    say(account.label, ended)
    const counted = count?.read()
    if (counted) usage.add({ start, caller: caller.id, account: account.id, ...counted, result: ended.outcome })
  }

  return {
    server,
    open: () => running.size,
    close({ waitMs = 0 } = {}) {
      closing ??= (async () => {
        const closed = new Promise(ok => server.close(ok))
        const waiting = new AbortController()
        await Promise.race([Promise.allSettled([...running]), sleep(waitMs, null, { signal: waiting.signal }).catch(() => {})])
        waiting.abort()
        server.closeAllConnections()
        await closed
        await Promise.allSettled([...running])
      })()
      return closing
    },
  }
}
