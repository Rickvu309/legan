import { setTimeout as sleep } from 'node:timers/promises'
import { createCount, createQuestion } from './hub-count.mjs'
import { GUEST_KINDS, JOIN, ME } from './hub-invite.mjs'
import { NOT_HEARD } from './hub-limits.mjs'
import { formsOf } from './hub-store.mjs'
import { MODEL_PATH, NAMED, NOT_A_PATH, TIMES, chosenIn, formOf, forward, newServer, readPrompt, refuse, routeOf, searchOf } from './hub-wire.mjs'
import { plain } from './proxy-wire.mjs'

export const LIMITS = { body: 50 * 1024 * 1024, each: 32, all: 64, guests: 32, joins: 8, ...TIMES }

function modelOf(body) {
  try {
    const { model } = JSON.parse(body)
    return typeof model === 'string' ? model : null
  } catch {
    return null
  }
}

const UNCOUNTED = {
  packed: 'This hub counts your tokens, and it can’t count a packed request. Send it without “content-encoding”.',
  stored: 'This hub counts your tokens, and it can’t count this kind of request. Send it without “background”, “previous_response_id” and “conversation”.',
}

const isPacked = headers => (headers['content-encoding'] ?? 'identity').trim().toLowerCase() !== 'identity'

const NOT_THAT_ONE = 'The account that this work was sent to isn’t on the hub now, is off, or doesn’t answer this kind of request or this model. The hub uses no other account for it.'

const among = (accounts, chosen) => (chosen === null ? accounts : accounts.filter(({ id }) => id === chosen))

const WORDS = { anthropic: 'Anthropic’s form', responses: 'OpenAI’s Responses form', chat: 'OpenAI’s chat form' }

function accountFor(accounts, { form, path }, body, guest) {
  let model
  const named = () => model === undefined ? model = modelOf(body) : model
  const allows = ({ models }) => !models || path === '/v1/models' || models.includes(named())
  const lists = path === '/v1/models' && form === 'responses' ? ['responses', 'chat'] : [form]
  const answers = account => formsOf(account).some(one => lists.includes(one))
  const account = accounts.find(account => account.on && answers(account) && (!guest || GUEST_KINDS.has(account.kind)) && allows(account))
  return { account, model }
}

const modelForAll = (accounts, guest, form) => accounts.find(account => account.on && formsOf(account).includes(form) && (!guest || GUEST_KINDS.has(account.kind)))?.models?.[0] ?? null

export function createDoor({ admit, again = async () => null, heard = () => true, accounts, guests = null, guard = null, limits, usage = null, log = () => {}, now = () => new Date() }) {
  if (typeof admit !== 'function') throw new TypeError('A hub needs a check of who may call.')
  const { body: maxBody, all, guests: mostOfGuests, joins: mostJoins, connectMs, idleMs, lingerMs } = { ...LIMITS, ...limits }
  const open = new Set()
  const ofGuests = new Set()
  const joining = new Set()
  const arriving = new Set()
  let closing = null

  const server = newServer(welcome)

  const asksMe = (req, caller) => guests && caller.invite && ['GET', 'DELETE'].includes(req.method) && req.url === ME

  function running(work, ...sets) {
    for (const set of sets) set.add(work)
    return work.finally(() => { for (const set of sets) set.delete(work) })
  }

  function welcome(req, res) {
    const { promise: settled, resolve: settle } = Promise.withResolvers()
    running(settled, arriving)
    return take(req, res, settle).finally(settle)
  }

  async function take(req, res, settle) {
    const form = formOf(req.headers)
    let admitted
    try {
      if (guests && req.method === 'POST' && req.url === JOIN) return await (closing || joining.size >= mostJoins ? refuse(res, form, 503, null, lingerMs) : running(guests.join(req, res, lingerMs), joining))
      admitted = await admit(req)
      if (!admitted?.caller) {
        const busy = admitted?.reason === 'busy' && 'This computer has too many requests open at the hub. Try again when one has finished.'
        for (const [name, value] of Object.entries(admitted?.headers ?? {})) res.setHeader(name, value)
        return await refuse(res, routeOf(req)?.form ?? form, admitted?.status ?? 503, busy || admitted?.message, lingerMs)
      }
      const { caller } = admitted
      const shared = caller.guest && !asksMe(req, caller)
      if (shared && !closing && ofGuests.size >= mostOfGuests) {
        log(`hub: ${plain(caller.name, 80)}: 503 refused, the teammates have as many requests open as they may.`)
        return await refuse(res, routeOf(req)?.form ?? form, 503, 'The hub is answering as many requests of teammates as it can. Try again when one has finished.', lingerMs)
      }
      const served = running(serve(req, res, caller), open, ...(shared ? [ofGuests] : []))
      settle()
      await served
    } catch (error) {
      log(`hub: a request failed: ${plain(error.code ?? error.name)}`)
      if (res.headersSent) res.destroy()
      else await refuse(res, form, 503, null, lingerMs)
    } finally {
      admitted?.done?.()
    }
  }

  async function serve(req, res, caller) {
    const { method, headers } = req
    const asked = chosenIn(req.url)
    const { chosen } = asked
    const url = chosen !== null && caller.guest ? '' : asked.url
    if (chosen !== null) res.setHeader(NAMED, '1')
    const route = routeOf({ method, url, headers })
    const form = route?.form ?? formOf(req.headers)
    const say = (label, { status, outcome }) => log(`hub: ${plain(caller.name, 80)}, ${plain(label, 80)}, ${form}: ${status} ${outcome}`)
    const no = async (status, message, headers = {}) => {
      say('no account', { status, outcome: 'refused' })
      for (const [name, value] of Object.entries(headers)) res.setHeader(name, value)
      await refuse(res, form, status, message, lingerMs)
    }
    if (closing) return no(503, 'The hub is stopping. Try again in a minute.')
    if (open.size >= all) return no(503, 'The hub is answering as many requests as it can. Try again when one has finished.')
    if (method === 'GET' && url === MODEL_PATH) {
      const [model, responses] = ['anthropic', 'responses'].map(form => modelForAll(among(accounts(), chosen), caller.guest, form))
      const body = JSON.stringify({ model, responses })
      return void res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }).end(body)
    }
    if (asksMe(req, caller)) return guests.me(req, res, caller)
    if (!route) return no(404, NOT_A_PATH)
    if (!guard || route.path === '/v1/models') return answer()
    const { refused, leave, tokens } = await guard.enter(caller)
    if (refused) return no(refused.status, refused.message, refused.headers)
    try {
      if (tokens && isPacked(req.headers)) await no(415, UNCOUNTED.packed)
      else await answer(tokens ? createQuestion() : null)
    } finally {
      leave()
    }

    async function answer(question = null) {
      const prompt = await readPrompt(req, res, maxBody, idleMs, question?.take)
      if (prompt.status === 499) return say('no account', { status: 499, outcome: 'left' })
      if (prompt.status) return no(prompt.status, prompt.message)
      if (question?.stored()) return no(400, UNCOUNTED.stored)
      const late = await again(req, caller) ?? (route.path === '/v1/models' ? null : await guard?.again(caller))
      if (late) return no(late.status, late.message, late.headers)
      if (caller.guest && !heard()) return no(NOT_HEARD.status, NOT_HEARD.message, NOT_HEARD.headers)
      const start = now()
      const { account, model } = accountFor(among(accounts(), chosen), route, prompt.body, caller.guest)
      if (!account) return no(403, chosen !== null ? NOT_THAT_ONE : `No account on the hub answers this request. Add or switch on one for ${WORDS[form]} and this model on the hub.`)
      const request = { id: null, start, caller: caller.id, account: account.id }
      const onBegin = found => {
        try {
          request.id = usage.begin({ ...request, ...found })
        } catch (error) {
          log(`hub: the beginning of an answer wasn’t counted: ${plain(error.code ?? error.name)}`)
        }
      }
      const count = usage && createCount(route, { key: account.key, headers: req.headers, question, model, onBegin })
      const ended = await forward({ req, res, prompt, route, search: searchOf(url), account, connectMs, count, guest: !!caller.guest })
      say(account.label, ended)
      const counted = count?.read()
      if (counted) usage.add({ ...request, ...counted, result: ended.outcome })
    }
  }

  return {
    server,
    open: () => open.size,
    close({ waitMs = 0 } = {}) {
      closing ??= (async () => {
        const closed = new Promise(ok => server.close(ok))
        const waiting = new AbortController()
        await Promise.race([Promise.allSettled(arriving).then(() => Promise.allSettled([...open, ...joining])), sleep(waitMs, null, { signal: waiting.signal }).catch(() => {})])
        waiting.abort()
        server.closeAllConnections()
        await closed
        await Promise.allSettled([...open, ...joining])
      })()
      return closing
    },
  }
}
