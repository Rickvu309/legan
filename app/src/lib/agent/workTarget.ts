import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { AiKind, SourceAnswer, SourcePick, ThisComputer } from '../../../../shared/index.ts'
import { createAsks } from '../asks.ts'
import { api, remote } from '../remote/index.ts'
import { useStore } from '../store.ts'
import { workTarget } from './computer.ts'

export type WillRunAsk = { kind: AiKind; sessionId?: string | null | undefined; pick?: SourcePick | null | undefined }

export type Resolve = (ask: WillRunAsk) => Promise<SourceAnswer>

const NO_COMPUTER = {} as ThisComputer
const NOBODY: SourceAnswer = { chosen: null, waiting: null, refused: null }

let scripted: Resolve | null = null
export const scriptWillRun = (resolve: Resolve | null): void => { scripted = resolve }

const latest = new Map<AiKind, SourceAnswer>()

const asks = createAsks<string, SourceAnswer>(async about => {
  const ask = JSON.parse(about) as WillRunAsk
  const answer = await (scripted?.(ask) ?? (remote() ? api().runs.resolve(ask) : NOBODY))
  if (!ask.sessionId) latest.set(ask.kind, answer)
  return answer
})

function useWillRun({ kind, sessionId = null, pick = null }: WillRunAsk): SourceAnswer {
  const computers = useStore(s => s.computers)
  const accounts = useStore(s => s.agentAccounts)
  const setting = useStore(s => s.computer)
  const about = JSON.stringify({ kind, sessionId, pick })
  const key = useMemo(() => JSON.stringify([
    computers?.map(c => [c.id, c.status, c.pausedAt, c.agents]), accounts?.map(a => [a.id, a.state, a.source]), setting?.agent, setting?.models, setting?.machine, setting?.routes,
  ]), [computers, accounts, setting])
  useEffect(() => asks.open(about), [about])
  useEffect(() => asks.ask(about, key), [about, key])
  const asked = useSyncExternalStore(asks.subscribe, () => asks.read(about))
  return asked.answer ?? (sessionId ? null : latest.get(kind)) ?? NOBODY
}

export function useWorkTarget(ask: WillRunAsk) {
  const { chosen, waiting, refused } = useWillRun(ask)
  const computer = useStore(s => s.computer) ?? NO_COMPUTER
  const listed = useStore(s => s.computers)
  const machine = ask.pick?.machine ?? null
  const found = useMemo(() => workTarget(computer, listed, { ...chosen, machine: machine ?? chosen?.machine ?? null }), [computer, listed, chosen, machine])
  const agentsOn = (id: string) => workTarget(computer, listed, { machine: id }).agentIds
  return { ...found, agentsOn, waiting, refused }
}
