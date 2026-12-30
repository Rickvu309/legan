import type { Context } from 'hono'
import { z } from 'zod'
import { HttpError, parseId, type Env } from '../../platform/index.ts'
import { isOpen } from './check.ts'
import { choiceFields, mayChoose, placesOf } from './choice.ts'
import type { Lane } from './parts.ts'
import { refusal } from './refusals.ts'
import { LEVELS, type Grant, type Level } from './store.ts'
import { isOwn } from './tokens.ts'

const MAX_QUERY = 16_384
const STATE = /^[\x20-\x7e]{0,4096}$/
const ONCE = ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource']

const askBody = z.object({ query: z.string().max(MAX_QUERY) })
const askId = z.string().min(1).max(200)
const workspaceId = z.string().min(1).max(200)
const openBody = z.object({ ask: askId, workspace: workspaceId.optional() })
const choiceBody = choiceFields.extend({ workspace: workspaceId })
const answerBody = z.object({ ask: askId, choice: choiceBody.nullable() })

function levelAsked(scope: string | null): Level | null {
  if (!scope) return 'read'
  const names = scope.split(' ')
  return LEVELS.findLast(level => names.includes(`legan:${level}`)) ?? null
}

const FAULTS = {
  invalid_request: 'Its request to connect is incomplete or has a mistake.',
  unsupported_response_type: 'It asked for an answer of a kind that Legan doesn’t give.',
  invalid_scope: 'It asked for a level that Legan doesn’t have.',
  invalid_target: 'It asked to connect to something other than Legan.',
}
type Fault = keyof typeof FAULTS

const namesApp = (clientId: string): boolean => (clientId.startsWith('https:') ? URL.canParse(clientId) : parseId('app', clientId) !== null)

function wanted(params: URLSearchParams, own: string): { level: Level; challenge: string } | Fault {
  const [type, challenge, resource] = ['response_type', 'code_challenge', 'resource'].map(name => params.get(name) || undefined)
  if (!type || !challenge || params.get('code_challenge_method') !== 'S256') return 'invalid_request'
  if (ONCE.some(name => params.getAll(name).length > 1) || !STATE.test(params.get('state') ?? '')) return 'invalid_request'
  if (type !== 'code') return 'unsupported_response_type'
  if (!isOwn(resource, own)) return 'invalid_target'
  const level = levelAsked(params.get('scope'))
  return level ? { level, challenge } : 'invalid_scope'
}

function backTo(redirectUri: string, answer: Record<string, string | null>): string {
  const params = new URLSearchParams(Object.entries(answer).filter((pair): pair is [string, string] => pair[1] !== null))
  return `${redirectUri}${redirectUri.includes('?') ? '&' : '?'}${params}`
}

const returnPlace = (redirectUri: string): string => {
  const { protocol, host } = new URL(redirectUri)
  return `${protocol}//${host}`
}

type Workspace = { id: Grant['workspace']; name: string; slug: string; isOpen: boolean }

const chosenOf = (workspaces: readonly Workspace[], id: string | undefined): Grant['workspace'] => {
  const chosen = workspaces.find(one => one.isOpen && one.id === id)
  if (!chosen) throw refusal('workspace_gone')
  return chosen.id
}

export const consent: Lane = (app, { platform: { config }, identity, records, store, apps, tries, address }) => {
  const { siteOrigin, mcp } = config
  const issuer = address && new URL(address).origin

  function onlyFromPage(c: Context<Env>): void {
    if (c.req.header('origin') !== siteOrigin) throw new HttpError(403, 'origin_refused', `Open this page at ${new URL(siteOrigin).host}.`)
    if (c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') throw new HttpError(415, 'unsupported_content_type', 'Send the request as JSON.')
    c.header('cache-control', 'no-store')
  }

  async function asker(c: Context<Env>): Promise<{ person: Grant['person']; workspaces: Workspace[] }> {
    const person = await identity.requireAccount(c)
    const workspaces = (await identity.workspacesOf(person)).map(({ id, name, slug }) => ({ id, name, slug, isOpen: isOpen(mcp, id) }))
    const mayConnect = workspaces.length ? workspaces.some(one => one.isOpen) : isOpen(mcp, person)
    if (!address || !mayConnect) throw refusal('agents_not_open')
    return { person, workspaces }
  }

  async function member(c: Context<Env>) {
    onlyFromPage(c)
    const found = await asker(c)
    if (!found.workspaces.length) throw refusal('workspace_missing')
    return found
  }

  const personOrNobody = (c: Context<Env>): Promise<Grant['person'] | null> => asker(c).then(({ person }) => person, (error: unknown) => {
    if (error instanceof HttpError && error.status === 401) return null
    throw error
  })

  app.post('/grants/ask', async c => {
    onlyFromPage(c)
    if (!address || mcp.mode === 'off') throw refusal('agents_not_open')
    const { query } = askBody.parse(await c.req.json())
    const params = new URLSearchParams(query)
    const [clientId, redirectUri] = ['client_id', 'redirect_uri'].map(name => (params.getAll(name).length === 1 ? params.get(name) : null))
    if (!clientId || !namesApp(clientId)) throw refusal('unknown_app')
    if (!redirectUri || !URL.canParse(redirectUri)) throw refusal('unknown_address')
    const taken = await tries.take(c.get('caller'), await personOrNobody(c))
    if (taken !== 'counted') throw refusal(taken)
    const known = await apps.known(clientId, redirectUri)
    if (typeof known === 'string') throw refusal(known)
    const state = params.get('state')
    const back = (error: Fault) => c.json({ fault: FAULTS[error], returnsTo: returnPlace(redirectUri), to: backTo(redirectUri, { error, state, iss: issuer }) })
    const asked = wanted(params, address)
    if (typeof asked === 'string') return back(asked)
    try {
      return c.json({ ask: await store.ask({ clientId, agent: known.agent, redirectUri, resource: address, level: asked.level, state }, asked.challenge) })
    } catch (error) {
      if (error instanceof HttpError && error.code === 'invalid_request') return back('invalid_request')
      throw error
    }
  })

  app.post('/grants/open', async c => {
    const { person, workspaces } = await member(c)
    const { ask, workspace: wished } = openBody.parse(await c.req.json())
    const workspace = chosenOf(workspaces, wished ?? (workspaces.find(one => one.isOpen && one.id === person) ?? workspaces.find(one => one.isOpen))?.id)
    const reader = { workspace, person }
    const asked = await store.openAsk(ask, reader)
    if (!asked) throw refusal('ask_gone')
    if (asked.answered) throw refusal('ask_answered')
    const [account, known] = await Promise.all([identity.account(person), placesOf(records, reader)])
    return c.json({ app: asked.agent, isNamed: asked.agent !== new URL(asked.redirectUri).host, returnsTo: returnPlace(asked.redirectUri), level: asked.level, email: account?.email ?? null, workspace, workspaces, ...known })
  })

  app.post('/grants/answer', async c => {
    const { person, workspaces } = await member(c)
    const { ask, choice } = answerBody.parse(await c.req.json())
    const reader = { workspace: choice ? chosenOf(workspaces, choice.workspace) : person, person }
    if (choice) {
      if (!mayChoose(choice, await placesOf(records, reader))) throw refusal('choice_gone')
    }
    const answered = await store.answerAsk(ask, reader, choice)
    if (!answered) throw refusal('ask_gone')
    if (answered === 'not_member') throw refusal('workspace_gone')
    if (answered === 'answered') throw refusal('ask_answered')
    const { redirectUri, state, code } = answered
    return c.json({ to: backTo(redirectUri, code === null ? { error: 'access_denied', state, iss: issuer } : { code, state, iss: issuer }) })
  })
}
