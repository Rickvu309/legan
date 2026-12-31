import { createServer } from 'node:http'
import { NOT_A_PATH, TIMES, formOf, forward, newServer, readPrompt, refuse, searchOf } from '../hub-wire.mjs'

const ROUTES = new Map([
  ['POST /v1/messages', 'anthropic'],
  ['POST /v1/messages/count_tokens', 'anthropic'],
  ['POST /v1/responses', 'responses'],
  ['POST /v1/responses/compact', 'responses'],
  ['POST /v1/chat/completions', 'chat'],
  ['GET /v1/models', null],
])

export function createOldDoor({ admit, accounts }) {
  const server = newServer(async (req, res) => {
    const form = formOf(req.headers)
    const admitted = await admit(req)
    if (!admitted.caller) return refuse(res, form, admitted.status, null)
    const [account] = accounts()
    if (req.method === 'GET' && req.url === '/legan/model') return void res.end(JSON.stringify({ model: account.models?.[0] ?? null }))
    const path = req.url.slice(0, req.url.length - searchOf(req.url).length)
    const known = ROUTES.get(`${req.method} ${path}`)
    if (known === undefined) return refuse(res, form, 404, NOT_A_PATH)
    const prompt = await readPrompt(req, res, 50 * 1024 * 1024, TIMES.idleMs)
    await forward({ req, res, prompt, route: { form: known ?? form, path }, search: searchOf(req.url), account })
  })
  return { server }
}

export function eitherDoor(t, old, before, now) {
  const front = createServer((req, res) => { (old() ? before : now).server.emit('request', req, res) })
  t.after(() => { front.close(); front.closeAllConnections() })
  return front
}
