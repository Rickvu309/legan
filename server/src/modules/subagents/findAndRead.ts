import { createHash, randomBytes } from 'node:crypto'
import { answerTools, beatUntil, takesUpTo, within, ToolRefused, type AccountId, type ModuleHandle, type Platform, type Tool, type Tx } from '../../platform/index.ts'
import { can } from '../../platform/agents/agentList.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { SubagentsHandle } from './index.ts'
import { CLOSED_HERE, noBuilds } from './answers.ts'
import type { Asking } from './ask.ts'
import type { AskFiles } from './askFiles.ts'
import type { BuildChat, Building } from './building.ts'
import { CALL, callIn, FILES } from './calls.ts'
import type { Consent } from './consent.ts'
import { createFilesAlong, type Along } from './filesAlong.ts'
import type { InTurn } from './inTurn.ts'
import { createKeys, type Holding } from './keys.ts'
import type { MoveSuggestions } from './moveSuggestions.ts'
import { namedOnly } from './namedOnly.ts'
import { isShut, ONLY_NAMED } from './rights.ts'
import { START_RULES, type QuestionFor, type ToChat } from './runTools.ts'
import { settingOf } from './setting.ts'
import { subagentNamed } from './shortNames.ts'
import { startTools } from './startTools.ts'
import type { Store } from './store.ts'
import { closedTo, openTitle } from './titles.ts'
import type { Working } from './work.ts'
import { chatsNamedIn, closed, missing, twice, namesIn, toolsOf, type Allowed } from './tools.ts'

const ROUTE = '/subagents/tools'
const PATH = `/api${ROUTE}`
const MAX_REQUEST_BYTES = 2_000_000
const BEAT_MS = 3_000

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex')
const listed = (tools: readonly Tool[]) => tools.map(one => one.listed)
const none = () => { throw closed() }

type ToolsRun = Parameters<Parameters<RunsHandle['tools']>[0]>[1]
type Deps = { moves: MoveSuggestions; platform: Platform; records: WorkspaceHandle; work: RunsHandle; store: Pick<Store, 'given' | 'hold' | 'isSubagent' | 'latest' | 'on'>; subagents: Pick<SubagentsHandle, 'start' | 'list' | 'stopFor'>; questionFor: QuestionFor; asking: Pick<Asking, 'ask' | 'allowed' | 'effective' | 'made' | 'wasAsked'>; askFiles: AskFiles; giving: Pick<Working, 'send' | 'takeBack'>; consent: Consent; inTurn: InTurn; builds: { isOpen: Building['isOpen']; tools(chat: () => BuildChat): readonly Tool[] } }

export function findAndRead({ moves, platform, records, work, store, subagents, questionFor, asking, askFiles, giving, consent, inTurn, builds }: Deps): Pick<ModuleHandle, 'routes'> {
  const { db, clock } = platform
  const keys = createKeys(platform)
  const isOpen = (workspace: AccountId, person: AccountId): boolean => person === workspace && store.on(workspace)

  const allowed = (tx: Tx, holding: Holding): Promise<Allowed | null> => namedOnly(tx, { records, runs: work, store }, holding)

  async function subagentAt(tx: Tx, { workspace, person, session }: Holding, name: string): Promise<string> {
    const rows = (await store.latest(tx, workspace, session)).filter(row => row.startedBy === person)
    const outside = await work.chats.holdOutside(tx, workspace, rows.map(row => row.session))
    const shut = await closedTo(work, { accountId: workspace, person, documentId: null }, rows.flatMap(row => row.from), { tx })
    const found = subagentNamed(rows.map(row => ({ ...row, title: openTitle(row, shut), clean: !outside.has(row.session) })), name, await store.given(tx, workspace, session))
    if ('refused' in found) throw new ToolRefused(found.refused)
    return found.found.session
  }

  const readTools = (holder: () => Holding) => toolsOf(work.search, db, allowed, holder, subagentAt, consent.read, (tx, { workspace, session }) => store.hold(tx, workspace, session))
  const chatNamed = (holding: Holding, name: string, isTakenBack = false): Promise<{ id: string; mustAsk: boolean }> => db.tx(async tx => {
    if (!isTakenBack) await asking.allowed(tx, holding)
    const ids = (await work.search.named(tx, { workspace: holding.workspace, person: holding.person }, [name])).get(name) ?? []
    if (ids.length === 1 && ids[0] === holding.session) throw new ToolRefused('That is the chat you are in.')
    const only = isTakenBack ? null : await allowed(tx, holding)
    const isShutHere = !!only && !only.names.has(name) && !(ids.length === 1 && only.own.has(ids[0]!))
    if (isShutHere && !only.asks) throw new ToolRefused(ONLY_NAMED)
    if (ids.length > 1) throw new ToolRefused(twice(name))
    if (!ids[0]) throw new ToolRefused(missing(name))
    return { id: ids[0], mustAsk: isShutHere }
  })
  const sends = async (holding: Holding, name: string, kind: 'ask' | 'review' | 'work', message: string, send: (id: string) => Promise<string>, { files, made }: Partial<Along> = {}): Promise<string> => {
    const { id, mustAsk } = await chatNamed(holding, name)
    if (made) return send(id)
    return (mustAsk ? await consent.write(holding, id, kind, message, files) : null) ?? send(id)
  }
  const along = createFilesAlong({ db, runs: work, askFiles, asking })
  const toChats = (signal: AbortSignal): ToChat => ({
    ...along,
    ask: (holding, name, question, asksInCall, kind, its, note) => sends(holding, name, kind, question, id => asking.ask(holding, id, question, signal, asksInCall, kind, its, note), its),
    work: (holding, name, message) => sends(holding, name, 'work', message, id => giving.send(holding, id, message)),
    takeBack: async (holding, name) => {
      const { id } = await chatNamed(holding, name, true)
      return await consent.withdraw(holding, id) ?? giving.takeBack(holding, id)
    },
  })
  const subagentTools = (holder: () => Holding, signal: AbortSignal) => [...startTools({ work, subagents, records, given: store.given, db, clock, questionFor, toChat: toChats(signal), readsNow: () => platform.config.messagesNow, inTurn, signal }, holder), moves.tool(holder)]
  const [reading, starting, building] = [listed(readTools(none)), listed(subagentTools(none, platform.shutdown)), listed(builds.tools(none))]

  type InFactory = Pick<ToolsRun, 'factory' | 'projectId'> & { agent: string }

  const buildsIn = async (tx: Tx, workspace: AccountId, { agent, factory, projectId }: InFactory): Promise<string | null> =>
    factory && projectId && can(agent, 'factoryChat') && store.on(workspace) && await builds.isOpen(tx, workspace) ? projectId : null

  const projectFor = async (tx: Tx, workspace: AccountId, run: InFactory): Promise<string | null> => {
    const project = await buildsIn(tx, workspace, run)
    return project && await settingOf(records, workspace, { tx }) ? project : null
  }

  async function whyNoBuilds(tx: Tx, run: ToolsRun): Promise<'member' | 'off' | 'shut' | null> {
    if (run.startedFrom !== null || !await buildsIn(tx, run.accountId, run)) return null
    if (run.startedBy !== run.accountId) return 'member'
    if (!await settingOf(records, run.accountId, { tx })) return 'off'
    return isShut({ outside: run.mode === 'outside', web: run.web }) ? 'shut' : null
  }

  async function mayStart(tx: Tx, { workspace, session, runId }: Pick<Holding, 'workspace' | 'session' | 'runId'>, agent: string): Promise<boolean> {
    if (!can(agent, 'runsSubagents') || !await settingOf(records, workspace, { tx }) || await store.isSubagent(tx, workspace, session)) return false
    return !!(await work.chats.asker(tx, workspace, runId))?.byHand
  }

  async function begin(tx: Tx, run: ToolsRun, hasTools: boolean): Promise<{ holding: Holding; canRead: boolean; canBuild: boolean } | null> {
    if (!isOpen(run.accountId, run.startedBy) || run.startedFrom !== null) return null
    const place = { runId: run.runId, workspace: run.accountId, person: run.startedBy, session: run.sessionId }
    const holder = { outside: run.mode === 'outside', web: run.web }
    const names = namesIn(run.message).length ? (await work.chats.ownWords(tx, run.accountId, run.startedBy, { run: run.runId })).flatMap(namesIn) : []
    const [shut, isExpected] = [isShut(holder), await mayStart(tx, place, run.agent)]
    if (isExpected) run.expects('subagents', shut)
    const mayBegin = hasTools && isExpected
    const isOpenFor = hasTools && !shut
    const canRead = isOpenFor && can(run.agent, 'readsChats')
    if (names.length) run.tell(await chatsNamedIn(tx, work.search, place, holder, names, canRead))
    if (shut && mayBegin) run.tell(CLOSED_HERE)
    const starts = !shut && mayBegin
    const canBuild = isOpenFor && !!(await projectFor(tx, run.accountId, run))
    return canRead || starts || canBuild ? { holding: { ...place, ...holder, starts }, canRead, canBuild } : null
  }

  work.addsInside(async (tx, { accountId: workspace, startedBy: person, runId, sessionId: session, agent, message, ...holder }) => {
    const asked = new Set(namesIn(message))
    if (!asked.size || !isOpen(workspace, person)) return null
    const names = [...new Set((await work.chats.ownWords(tx, workspace, person, { run: runId })).flatMap(namesIn))].filter(name => asked.has(name))
    if (!names.length) return null
    return chatsNamedIn(tx, work.search, { workspace, person, session, runId }, holder, names, !isShut(holder) && can(agent, 'readsChats') && await keys.has(tx, runId))
  })

  work.tools(async (tx, run) => {
    const noBuild = await whyNoBuilds(tx, run)
    if (noBuild) run.tell(noBuilds(noBuild))
    const begun = await begin(tx, run, true)
    if (!begun) return null
    const { holding, canRead, canBuild } = begun
    const token = `subs_${randomBytes(32).toString('base64url')}`
    await keys.keep(tx, holding, hashOf(token))
    return { path: PATH, token, allow: [...(canRead ? reading : []), ...(holding.starts ? starting : []), ...(canBuild ? building : [])].map(({ name }) => `mcp__legan__${name}`) }
  }, { path: PATH, tools: [...reading, ...starting, ...building], instructions: START_RULES, instructionsFor: 'start_subagent' }, async (tx, run) => void await begin(tx, run, false))

  return {
    routes(app) {
      app.all(ROUTE, takesUpTo(MAX_REQUEST_BYTES), async c => {
        if (c.req.header('origin') !== undefined || c.req.header('cookie') !== undefined) throw closed()
        const token = /^Bearer (subs_[\w-]+)$/.exec(c.req.header('authorization') ?? '')?.[1]
        const key = token ? await keys.holding(hashOf(token)) : null
        const run = key && isOpen(key.workspace, key.person) ? await work.get(key.workspace, key.runId) : null
        if (!key || run?.state !== 'running') throw closed()
        if (c.req.method !== 'POST') return c.body(null, 405)
        const left = new AbortController()
        const holding: Holding = { ...key, outside: key.outside || run.mode === 'outside', web: run.web, agent: run.agent, call: callIn(c.req.header(CALL)), filesSent: c.req.header(FILES) === 'sent' }
        const project = run.factory && !isShut(holding) ? await db.tx(tx => projectFor(tx, key.workspace, run)) : null
        const tools = isShut(holding) ? [] : [...(can(run.agent, 'readsChats') ? readTools(() => holding) : []), ...(key.starts ? subagentTools(() => holding, left.signal) : []), ...(project ? builds.tools(() => ({ workspace: key.workspace, session: key.session, run: key.runId, project, call: holding.call })) : [])]
        const answer = answerTools(await c.req.text(), tools, tools.some(({ name }) => name === 'start_subagent') ? START_RULES : undefined)
        const soon = await within(answer, BEAT_MS)
        if (!soon) return c.body(beatUntil(answer, BEAT_MS, () => left.abort()), 200, { 'content-type': 'application/json', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' })
        const reply = soon.value
        c.header('cache-control', 'no-store')
        return reply ? c.json(reply) : c.body(null, 202)
      })
    },
  }
}
