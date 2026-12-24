import { useEffect, useMemo, useState } from 'react'
import type { AgentId, AiKind, SourceAnswer, SourcePick, ThisComputer } from '../../../../shared/index.ts'
import { chosenComputer, computersOf, modelOf, modelsOf, workTarget } from '../../lib/agent/computer.ts'
import { api, remote } from '../../lib/remote/index.ts'
import { useStore } from '../../lib/store.ts'

export type WillRunAsk = { kind: AiKind; sessionId?: string | null | undefined; pick?: SourcePick | null | undefined }

export type Resolve = (ask: WillRunAsk) => Promise<SourceAnswer>

const NO_COMPUTER = {} as ThisComputer
const NOBODY: SourceAnswer = { chosen: null, waiting: null, refused: null }

let scripted: Resolve | null = null
export const scriptWillRun = (resolve: Resolve | null): void => { scripted = resolve }

const latest = new Map<AiKind, SourceAnswer>()

const answerTo = async (ask: WillRunAsk): Promise<SourceAnswer> => scripted?.(ask) ?? (remote() ? api().runs.resolve(ask) : NOBODY)

function useWillRun({ kind, sessionId = null, pick = null }: WillRunAsk): SourceAnswer {
  const computers = useStore(s => s.computers)
  const accounts = useStore(s => s.agentAccounts)
  const setting = useStore(s => s.computer)
  const about = JSON.stringify({ kind, sessionId, pick })
  const key = useMemo(() => JSON.stringify([
    computers?.map(c => [c.id, c.status, c.pausedAt, c.agents]), accounts?.map(a => [a.id, a.state, a.source]), setting?.agent, setting?.models, setting?.machine, setting?.routes,
  ]), [computers, accounts, setting])
  const [asked, setAsked] = useState<{ about: string; answer: SourceAnswer } | null>(null)
  useEffect(() => {
    let current = true
    const ask = JSON.parse(about) as WillRunAsk
    answerTo(ask).then(answer => {
      if (!current) return
      if (!ask.sessionId) latest.set(ask.kind, answer)
      setAsked({ about, answer })
    }, () => {})
    return () => { current = false }
  }, [about, key])
  return asked?.about === about ? asked.answer : (sessionId ? null : latest.get(kind)) ?? NOBODY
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

export function useRunTarget(sessionId: string | null | undefined) {
  const { chosen, target, agentIds } = useWorkTarget({ kind: 'chat', sessionId })
  return { name: chosen?.name ?? null, agentIds, target, model: (id: AgentId) => modelOf(target, id), models: (id: AgentId) => modelsOf(target, id) }
}

export function startComputer({ computers, computer }: Parameters<typeof computersOf>[0], prefer: string | null = null): ReturnType<typeof chosenComputer> {
  const { list } = computersOf({ computers, computer })
  const online = list.filter(c => c.status === 'online')
  return online.find(c => c.id === prefer) ?? online.find(c => c.id === computer?.machine) ?? online[0] ?? chosenComputer(computer, list)
}
