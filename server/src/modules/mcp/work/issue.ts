import { AGENT_IDS, AGENTS } from '../../../platform/agents/agentList.ts'
import { HttpError, newId, parseId, ToolRefused, type MachineId, type RunId, type Tx } from '../../../platform/index.ts'
import { factLine, lineOf, shownFact } from '../kinds/facts.ts'
import { namedIn } from '../kinds/matching.ts'
import { ONLY_NAMED } from '../kinds/runs.ts'
import { oneLine } from '../names.ts'
import { MISSING, type Named, type Scope, type WriteScope } from '../scope.ts'
import type { Actor, JudgedActor, Outcome, Parts, WorkTarget, WriteCall, WritePart } from '../types.ts'

const LONGEST_NAME = 80
const AT_WORK: readonly unknown[] = ['queued', 'running', 'stopping', 'waiting_input']
const USED_BEFORE: readonly string[] = ['not_waiting', 'run_superseded', 'session_busy']
const FULL = 'computer_full'

const ONE_ISSUE = 'Start one issue at a time. Nothing was started.'
const NAME_THE_AGENT = 'To choose a model or a computer, name the agent too. Nothing was started.'
const OF_SOMEBODY_ELSE = 'Somebody else’s Legan already works on this issue, so nothing was started.'
const CLOSED_THREAD = 'Legan already works on this issue, in a thread that this connection can’t open. Nothing was started.'
const NOT_WAITING = 'This question doesn’t wait for an answer any more, so this answer was not used. Somebody may have answered it first. Look at the run to see how it goes on.'
const OF_A_BUILD = 'This run is a build of a work order, so it can’t be stopped here. Use stop_work with kind work_order and the order or attempt id.'
const ONLY_THE_PERSON = 'The person keeps their chats closed to agents, so only they can read and answer what this thread asks.'
const LISTED = 10

type Going = { run: RunId; isOwn: boolean }

class AtWork extends Error {
  readonly going: Going
  constructor(going: Going) {
    super('Legan already works on this issue.')
    this.going = going
  }
}

const writerOf = ({ agent: { id, name } }: Actor) => ({ by: 'connection' as const, agent: { id, name: oneLine(name, LONGEST_NAME) } })

async function tellOf(tx: Tx, call: WriteCall, actor: JudgedActor, { run, isOwn: own }: Going): Promise<void> {
  const scope = await call.scopeIn(tx)
  if (!own) throw new ToolRefused(OF_SOMEBODY_ELSE)
  if (!(await scope.keep([run], id => ({ runs: [id] }))).length) throw new ToolRefused(CLOSED_THREAD)
  await actor.done(tx, [{ kind: 'run', id: run, before: null, after: null }])
}

const isOwn = async (runs: Parts['runs'], tx: Tx, { workspace, person }: Actor, run: RunId): Promise<boolean> => (await runs.askedBy(tx, workspace, run))?.person === person

async function requireNew(runs: Parts['runs'], tx: Tx, actor: Actor, runId: RunId): Promise<void> {
  const run = await runs.get(actor.workspace, runId, { tx })
  if (run?.state === 'failed') throw new ToolRefused(run.error ?? MISSING)
}

export async function answerRun(runs: Parts['runs'], { id, text }: { id: string; text: string }, call: WriteCall, before: Named = {}) {
  const runId = parseId('run', id)
  if (!runId) throw new ToolRefused(MISSING)
  await call.act(async ({ actorFor, key }) => {
    const actor = actorFor({ ...before, runs: [runId] })
    const { workspace, person } = actor
    const still: JudgedActor['still'] = async (tx, about) => {
      const run = await runs.get(workspace, runId, { tx })
      await actor.still(tx, { ...about, ...(run?.issueId && { issues: [run.issueId] }) })
      if (!run || !(await isOwn(runs, tx, actor, runId))) throw new ToolRefused(MISSING)
      if (run.work) await actor.mayBuild(tx, run.work)
      else if (await runs.search.onlyNamed(tx, workspace)) throw new ToolRefused(ONLY_NAMED)
    }
    try {
      await runs.answer(workspace, runId, { startedBy: person, text, requestId: key, writtenBy: writerOf(actor) }, {
        still,
        async done(tx, touched) {
          for (const one of touched) if (one.before === null) await requireNew(runs, tx, actor, one.id)
          await actor.done(tx, [...touched])
        },
      })
    } catch (error) {
      throw error instanceof HttpError && USED_BEFORE.includes(error.code) ? new ToolRefused(NOT_WAITING) : error
    }
  })
}

export function choices(machines: Parts['machines']) {
  async function computerNamed({ workspace, person }: Actor, asked: string): Promise<MachineId> {
    const own = await machines.list(workspace, undefined, person)
    const found = namedIn(own, ({ id, name }) => [id, name])(asked)
    const one = found.find(({ id }) => id === asked) ?? (found.length === 1 ? found[0] : undefined)
    if (one) return one.id
    const listed = factLine('Computers', (found.length ? found : own).slice(0, LISTED).map(({ id, name }) => ({ id, name, outside: false })))
    throw new ToolRefused(`${found.length ? 'More than one computer is' : 'No computer of yours is'} named “${oneLine(asked)}”. ${found.length ? 'Give the id. ' : ''}${listed} Nothing was started.`)
  }

  async function requireModel(tx: Tx, { workspace, person }: Actor, { model, machine, source }: { model: string; machine: MachineId | null; source: string | null }, program: (typeof AGENT_IDS)[number]): Promise<void> {
    if (AGENTS[program].models === 'any' || parseId('asrc', source?.split('/')[0] ?? '')) return
    const places = (await machines.list(workspace, tx, person)).filter(({ id }) => !machine || id === machine)
    const listed = [...new Set(places.flatMap(({ agents }) => agents.find(({ id }) => id === program)?.models ?? []))]
    if (listed.length && !listed.includes(model)) throw new ToolRefused(`${AGENTS[program].name} has no model “${oneLine(model)}” there. ${factLine('Models', { own: listed.slice(0, LISTED).map(name => oneLine(name, LONGEST_NAME)).join(', ') })}. Nothing was started.`)
  }

  return { computerNamed, requireModel }
}

export const issueTargets = ({ platform: { db, clock }, records, machines, runs }: Pick<Parts, 'platform' | 'records' | 'machines' | 'runs'>): readonly WorkTarget[] => {
  async function goingOn(tx: Tx, actor: Actor, issue: string, beside?: string): Promise<Going | null> {
    const threads = await records.list(actor.workspace, 'agentSessions', { issue, fields: ['runs'], tx })
    for (const { id, data } of threads) {
      const last = data?.runs.at(-1)
      const run = parseId('run', last?.id)
      if (id !== beside && run && AT_WORK.includes(last?.state)) return { run, isOwn: await isOwn(runs, tx, actor, run) }
    }
    return null
  }

  async function threadOf(tx: Tx, scope: WriteScope, actor: Actor, issue: string): Promise<string | null> {
    if (await runs.search.onlyNamed(tx, actor.workspace)) return null
    const last = await runs.latestForIssue(actor.workspace, issue, { tx, startedBy: actor.person, ownOnly: true })
    const run = parseId('run', last?.runId)
    return last && run && (await scope.keep([run], id => ({ runs: [id] }))).length ? last.sessionId : null
  }

  const { computerNamed, requireModel } = choices(machines)

  const starting = (issue: string, { agent, model, computer }: Omit<Parameters<WorkTarget['start']>[0], 'ids'>, call: WriteCall) => async ({ actorFor, key }: WritePart): Promise<void> => {
    const actor = actorFor({ issues: [issue] })
    const { workspace, person } = actor
    const program = AGENT_IDS.find(id => id === agent)
    if (!program && (model !== null || computer !== null)) throw new ToolRefused(NAME_THE_AGENT)
    const found = await db.tx(async tx => {
      const scope = await call.scopeIn(tx)
      await scope.require({ issues: [issue] })
      const going = await goingOn(tx, actor, issue)
      if (going) return { going }
      const data = (await records.get(workspace, 'issues', issue, { tx }))?.data
      if (!data) throw new ToolRefused(MISSING)
      return { data, thread: await threadOf(tx, scope, actor, issue), projects: scope.grant.projects }
    })
    if (found.going) return db.tx(tx => tellOf(tx, call, actor, found.going))
    const { data, thread, projects } = found
    const inputs = await runs.issueInputs(workspace, issue, { person, ...(projects !== 'all' && { projects }) })
    if (!inputs) throw new ToolRefused(MISSING)
    const machine = computer === null ? null : await computerNamed(actor, computer)
    const sessionId = thread ?? newId('ses', clock.now().getTime())
    try {
      await runs.start(workspace, {
        sessionId, requestId: key, issueId: issue, title: data.title, startedBy: person, writtenBy: writerOf(actor),
        sources: inputs.sources, inputs: inputs.inputs,
        ...(program && { agent: program, model, machineId: machine, pick: { agent: program, model, ...(machine && { machine }) } }),
      }, {
        still: (tx, about) => actor.still(tx, { ...about, documents: inputs.sources }),
        done: actor.done,
        async also(tx, run) {
          const going = await goingOn(tx, actor, issue, sessionId)
          if (going) throw new AtWork(going)
          if (program && model) await requireModel(tx, actor, { model, machine, source: run.choice?.source ?? null }, program)
          if (run.state === 'queued' && run.queuedCause && run.queuedCause !== FULL) throw new ToolRefused(`${run.queuedReason ?? 'No computer can do this now.'} Nothing was started.`)
          await requireNew(runs, tx, actor, run.id)
        },
      })
    } catch (error) {
      if (error instanceof AtWork) return db.tx(tx => tellOf(tx, call, actor, error.going))
      if (!(error instanceof HttpError) || error.code !== 'session_busy') throw error
      await db.tx(async tx => {
        await call.scopeIn(tx)
        const going = await goingOn(tx, actor, issue)
        if (!going) throw error
        await tellOf(tx, call, actor, going)
      })
    }
  }

  return [{
    kind: 'issue',
    app: 'office',
    tools: [],

    async start({ ids, ...choice }, call) {
      const [issue, ...more] = ids
      if (!issue || more.length) throw new ToolRefused(ONE_ISSUE)
      await call.act(
        { about: 'start', write: starting(issue, choice, call) },
        {
          about: 'issue',
          write: ({ actorFor, key, earlier }) => db.tx(async tx => {
            const actor = actorFor({ issues: [issue] })
            const scope = await call.scopeIn(tx)
            const begun = earlier.find(({ kind, before, after }) => kind === 'run' && before === null && after !== null)
            const runId = parseId('run', begun?.id)
            const run = runId && await runs.get(actor.workspace, runId, { tx })
            if (!run) return actor.done(tx, [])
            const result = await scope.change({ issues: [issue] }, idOf => records.forAgents.delegateIssue(tx, scope.grant, actor.agent, { key, issue, session: run.sessionId, newLine: () => idOf('activity') }))
            return actor.done(tx, result?.status === 'applied' ? [{ kind: 'issue', id: issue, before: result.record.rev - 1, after: result.record.rev }] : [])
          }),
        },
      )
    },

    answer: (asked, call) => answerRun(runs, asked, call),

    async stop(id, call) {
      const runId = parseId('run', id)
      if (!runId) throw new ToolRefused(MISSING)
      await call.act(async ({ actorFor }) => {
        const actor = actorFor({ runs: [runId] })
        const stopped = await runs.stop(actor.workspace, runId, {
          done: (tx, touched) => actor.done(tx, [...touched]),
          async still(tx, about) {
            await actor.still(tx, about)
            if (!(await isOwn(runs, tx, actor, runId))) throw new ToolRefused(MISSING)
            if ((await runs.get(actor.workspace, runId, { tx }))?.work) throw new ToolRefused(OF_A_BUILD)
          },
        })
        if (!stopped) throw new ToolRefused(MISSING)
      })
    },

    async tell(did, { records: changed }: Outcome, call) {
      const told = changed.find(({ kind }) => kind === 'run')
      const id = parseId('run', told?.id)
      if (!told || !id) return null
      return db.tx(async tx => {
        const scope: Scope = await call.scopeIn(tx)
        const run = (await scope.keep([id], one => ({ runs: [one] }))).length ? await runs.get(scope.grant.workspace, id, { tx }) : null
        const isNew = told.before !== told.after
        const lead = { start: isNew ? 'Started' : 'Legan already works on this issue, so this is the thread that is there', answer: 'Answered', stop: isNew ? 'Stopped' : 'Nothing was stopped' }[did]
        if (!run) return { text: `${lead}: ${id}. It can’t be opened by this connection now.`, data: { kind: 'run', id, missing: true } }
        const { sessionId, issueId, agent, model } = run
        const state = runs.shownState(run)
        const closed = did === 'start' && await runs.search.onlyNamed(tx, scope.grant.workspace) ? ONLY_THE_PERSON : null
        const turns = state === 'waiting_input' ? (await records.get(scope.grant.workspace, 'agentSessions', sessionId, { tx }))?.data?.runs : null
        const isAnswered = !!turns && turns.at(-1)?.id !== id
        const waits = isAnswered ? null : state === 'waiting_input' ? 'Waiting for an answer' : state === 'queued' ? run.queuedReason ?? 'Waiting for a computer' : null
        const said = did !== 'stop' ? null : state === 'stopping' ? 'It is asked to stop and ends in a moment.' : isNew ? null : isAnswered ? 'It was answered already, and the thread goes on in a newer run.' : state === 'waiting_input' ? 'It waits for an answer and does nothing meanwhile.' : `It had already ended: ${state}.`
        return {
          text: [lineOf(lead, { id }, state, { own: `thread ${sessionId}` }, issueId ? { own: `issue ${issueId}` } : null, { own: [agent, model].filter(Boolean).join(' ') }), waits && factLine('waits', { own: waits }), said, closed, did === 'stop' ? null : `To follow it, wait for ${id}.`].filter(Boolean).join('\n'),
          data: { kind: 'run', id, status: shownFact(state), thread: sessionId, issue: issueId, agent, model, ...(waits && { waits }), changed: isNew, next: [id] },
        }
      })
    },
  }]
}
