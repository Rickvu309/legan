import type { Context } from 'hono'
import { z } from 'zod'
import { HttpError, parseId, type Env } from '../../platform/index.ts'
import { isOpen } from './check.ts'
import type { Lane, Parts } from './parts.ts'
import { LEVELS, type Choice, type Grant, type Level, type Reader } from './store.ts'
import { isOwn } from './tokens.ts'

const MAX_QUERY = 16_384
const MAX_CHOSEN = 150
const MAX_PROJECT = 200
const MAX_REPOSITORY = 300
const STATE = /^[\x20-\x7e]{0,4096}$/
const ONCE = ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource']

const askBody = z.object({ query: z.string().max(MAX_QUERY) })
const askId = z.string().min(1).max(200)
const workspaceId = z.string().min(1).max(200)
const openBody = z.object({ ask: askId, workspace: workspaceId.optional() })
const places = (longest: number) => z.array(z.string().min(1).max(longest)).max(MAX_CHOSEN).transform(chosen => [...new Set(chosen)])
const choiceBody = z.object({
  workspace: workspaceId,
  level: z.enum(LEVELS),
  projects: z.union([z.literal('all'), places(MAX_PROJECT).refine(chosen => chosen.length > 0, 'Choose at least one project.')]),
  repositories: z.union([z.literal('all'), places(MAX_REPOSITORY)]),
})
const answerBody = z.object({ ask: askId, choice: choiceBody.nullable() })

const REFUSED = {
  unknown_app: [400, 'Legan doesn’t know this app. Go back to the app and connect again.'],
  unknown_address: [400, 'This app asked to go back to an address it didn’t register, so Legan won’t send you there.'],
  busy: [503, 'Legan is checking too many apps right now. Try again in a minute.'],
  too_many_asks: [429, 'Too many requests to connect. Try again later.'],
  log_in_first: [429, 'Many apps are asking to connect right now. Log in to Legan first.'],
  agents_not_open: [403, 'Connecting agents to Legan isn’t open yet.'],
  workspace_missing: [409, 'Create your workspace first.'],
  workspace_gone: [409, 'You can’t connect an agent to this workspace now. Reload the page and choose again.'],
  ask_gone: [410, 'This request has expired, or someone else opened it. Go back to the app and connect again.'],
  ask_answered: [409, 'This request was already answered. If the app isn’t connected, go back to it and connect again.'],
  choice_gone: [409, 'A project or repository you chose is no longer there. Reload the page and choose again.'],
} as const

const refusal = (code: keyof typeof REFUSED): HttpError => new HttpError(REFUSED[code][0], code, REFUSED[code][1])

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

async function placesOf(records: Parts['records'], reader: Reader) {
  const [projects, orders, computers] = await Promise.all([
    records.list(reader, 'projects', { fields: ['name'] }),
    records.list(reader, 'workOrders', { fields: ['repository'] }),
    records.list(reader, 'computers', { fields: ['repos'] }),
  ])
  const repositories = [...orders.map(({ data }) => data?.repository), ...computers.flatMap(({ data }) => data?.repos?.map(({ key }) => key) ?? [])]
  return {
    projects: projects.map(({ id, data }) => ({ id, name: data?.name || 'Untitled' })),
    repositories: [...new Set(repositories.filter((key): key is string => typeof key === 'string' && key !== ''))],
  }
}

const chosenOf = (workspaces: readonly Workspace[], id: string | undefined): Grant['workspace'] => {
  const chosen = workspaces.find(one => one.isOpen && one.id === id)
  if (!chosen) throw refusal('workspace_gone')
  return chosen.id
}

const holds = (known: readonly string[], chosen: Choice['projects']): boolean => {
  if (chosen === 'all') return true
  const all = new Set(known)
  return chosen.every(one => all.has(one))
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
      const { projects, repositories } = await placesOf(records, reader)
      if (!holds(projects.map(({ id }) => id), choice.projects) || !holds(repositories, choice.repositories)) throw refusal('choice_gone')
    }
    const answered = await store.answerAsk(ask, reader, choice)
    if (!answered) throw refusal('ask_gone')
    if (answered === 'not_member') throw refusal('workspace_gone')
    if (answered === 'answered') throw refusal('ask_answered')
    const { redirectUri, state, code } = answered
    return c.json({ to: backTo(redirectUri, code === null ? { error: 'access_denied', state, iss: issuer } : { code, state, iss: issuer }) })
  })
}
