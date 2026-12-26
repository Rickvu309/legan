import { setTimeout as sleep } from 'node:timers/promises'
import { createCount } from './hub-count.mjs'
import { GUEST_KINDS, JOIN, ME } from './hub-invite.mjs'
import { formsOf } from './hub-store.mjs'
import { MODEL_PATH, TIMES, formOf, forward, newServer, readPrompt, refuse, routeOf, searchOf } from './hub-wire.mjs'
import { plain } from './proxy-wire.mjs'

export const LIMITS = { body: 50 * 1024 * 1024, each: 32, all: 64, guests: 32, joins: 8, ...TIMES }

function modelOf(body) {
  try {
    return JSON.parse(body)?.model ?? null
  } catch {
    return null
  }
}

const WORDS = { anthropic: 'Anthropic’s form', responses: 'OpenAI’s Responses form', chat: 'OpenAI’s chat form' }

function accountFor(accounts, { form, path }, body, guest) {
  let model
  const named = () => model === undefined ? model = modelOf(body) : model
  const allows = ({ models }) => !models || path === '/v1/models' || models.includes(named())
  const lists = path === '/v1/models' && form === 'responses' ? ['responses', 'chat'] : [form]
  const answers = account => formsOf(account).some(one => lists.includes(one))
  return accounts.find(account => account.on && answers(account) && (!guest || GUEST_KINDS.has(account.kind)) && allows(account))
}

const modelForAll = (accounts, guest) => accounts.find(({ on, form, kind }) => on && form === 'anthropic' && (!guest || GUEST_KINDS.has(kind)))?.models?.[0] ?? null

export function createDoor({ admit, accounts, guests = null, limits, usage = null, log = () => {} }) {
  if (typeof admit !== 'function') throw new TypeError('A hub needs a check of who may call.')
  const { body: maxBody, all, guests: mostOfGuests, joins: mostJoins, connectMs, idleMs, lingerMs } = { ...LIMITS, ...limits }
  const open = new Set()
  const ofGuests = new Set()
  const joining = new Set()
  let closing = null

  const server = newServer(welcome)

  const asksMe = (req, caller) => guests && caller.invite && ['GET', 'DELETE'].includes(req.method) && req.url === ME

  function running(work, ...sets) {
    for (const set of sets) set.add(work)
    return work.finally(() => { for (const set of sets) set.delete(work) })
  }

  async function welcome(req, res) {
    const form = formOf(req.headers)
    let admitted
    try {
      if (guests && req.method === 'POST' && req.url === JOIN) return await (closing || joining.size >= mostJoins ? refuse(res, form, 503, null, lingerMs) : running(guests.join(req, res, lingerMs), joining))
      admitted = await admit(req)
      if (!admitted?.caller) {
        const busy = admitted?.reason === 'busy' && 'This computer has too many requests open at the hub. Try again when one has finished.'
        return await refuse(res, routeOf(req)?.form ?? form, admitted?.status ?? 503, busy, lingerMs)
      }
      const { caller } = admitted
      const shared = caller.guest && !asksMe(req, caller)
      if (shared && !closing && ofGuests.size >= mostOfGuests) {
        log(`hub: ${plain(caller.name, 80)}: 503 refused, the teammates have as many requests open as they may.`)
        return await refuse(res, routeOf(req)?.form ?? form, 503, 'The hub is answering as many requests of teammates as it can. Try again when one has finished.', lingerMs)
      }
      await running(serve(req, res, caller), open, ...(shared ? [ofGuests] : []))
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
    if (open.size >= all) return no(503, 'The hub is answering as many requests as it can. Try again when one has finished.')
    if (req.method === 'GET' && req.url === MODEL_PATH) {
      const body = JSON.stringify({ model: modelForAll(accounts(), caller.guest) })
      return void res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }).end(body)
    }
    if (asksMe(req, caller)) return guests.me(req, res, caller)
    if (!route) return no(404, 'The hub doesn’t answer this address.')
    const prompt = await readPrompt(req, res, maxBody, idleMs)
    if (prompt.status === 499) return say('no account', { status: 499, outcome: 'left' })
    if (prompt.status) return no(prompt.status, prompt.message)
    const account = accountFor(accounts(), route, prompt.body, caller.guest)
    if (!account) return no(403, `No account on the hub answers this request. Add or switch on one for ${WORDS[form]} and this model on the hub.`)
    const count = usage && createCount(route, { key: account.key, headers: req.headers })
    const ended = await forward({ req, res, prompt, route, search: searchOf(req.url), account, connectMs, count, guest: !!caller.guest })
    say(account.label, ended)
    const counted = count?.read()
    if (counted) usage.add({ start, caller: caller.id, account: account.id, ...counted, result: ended.outcome })
  }

  return {
    server,
    open: () => open.size,
    close({ waitMs = 0 } = {}) {
      closing ??= (async () => {
        const closed = new Promise(ok => server.close(ok))
        const waiting = new AbortController()
        await Promise.race([Promise.allSettled([...open, ...joining]), sleep(waitMs, null, { signal: waiting.signal }).catch(() => {})])
        waiting.abort()
        server.closeAllConnections()
        await closed
        await Promise.allSettled([...open, ...joining])
      })()
      return closing
    },
  }
}
