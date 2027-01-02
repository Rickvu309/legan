import type { AgentSession, SourcePick } from '../../../../shared/index.ts'
import { isAddress } from '../../lib/accounts/accounts.ts'
import { isHubSource } from '../../lib/hubs/hubs.ts'
import { latestRun } from '../../lib/agent/agentSession.ts'
import { agentOf, AGENTS, modelOf, modelShortName, recordAgents } from '../../lib/agent/computer.ts'
import type { AppState } from '../../lib/store.ts'
import type { EditPreview } from './editChoice.ts'
import { followUpPick, modelStill, type Touched } from './pick.ts'
import { startComputer } from './workTarget.ts'

type Chat = Pick<AgentSession, 'runs'> & { model?: string | undefined }
type State = Pick<AppState, 'agentRuns' | 'computers' | 'computer'>

const factsOf = (chat: Chat, { agentRuns, ...state }: State) => {
  const run = latestRun(chat)
  const record = run && agentRuns?.find(one => one.id === run.id)
  return { run, record, asked: record?.requestedModel ?? run?.model ?? null, computer: startComputer(state, record?.machine) }
}

export function modelFor(chat: Chat, state: State): string | null {
  const { run, computer } = factsOf(chat, state)
  return modelStill({ agents: recordAgents(computer) }, run?.agent, chat.model)
}

export function changedPick(chat: Chat, state: State, touched?: Touched | null): SourcePick | null {
  const { run, record, asked, computer } = factsOf(chat, state)
  const source = record?.choice?.source
  const there = { agents: recordAgents(computer), models: state.computer?.models }
  const isGone = !!run?.agent && !!record?.choice?.modelChosen && !!asked && !isAddress(source) && !isHubSource(source)
    && AGENTS[run.agent].reports && !!agentOf(there, run.agent).models?.length && !agentOf(there, run.agent).models?.includes(asked)
  const model = modelFor(chat, state)
  if (isGone && !touched && (!model || model === asked)) return { agent: run.agent, model: modelOf(there, run.agent).value, usualModel: true }
  return followUpPick(run ? { agent: run.agent, asked, source: source ?? null } : null, model, touched)
}

export function otherModelLine(chat: Chat, state: State, edit?: EditPreview): string | null {
  const { run, record, asked } = factsOf(chat, state)
  if (!run || record?.work) return null
  const pick = edit ? edit.original.pick : changedPick(chat, state)
  const agent = pick?.agent ?? edit?.original.agent ?? run.agent
  const model = pick?.model ?? edit?.original.model
  const nameOf = (id: typeof agent, value: string | null | undefined) => modelShortName(value, id) ?? value
  const [next, before] = [nameOf(agent, model), nameOf(run.agent, asked)]
  const same = agent === run.agent
  const usesDefault = pick && before && !isAddress(pick.source)
  if (same && (next ? next === before : !usesDefault)) return null
  const label = AGENTS[agent].label
  return `Your reply goes to ${next ?? (same ? `the default model of ${label}` : label)}. ${before ?? AGENTS[run.agent].label} did the work so far.`
}
