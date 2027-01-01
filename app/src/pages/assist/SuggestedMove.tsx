import { useRef, useState } from 'react'
import type { AgentSession } from '../../../../shared/index.ts'
import { Button, openDialog, toast } from '../../design-system/index.ts'
import { AGENT_NAME, latestRun } from '../../lib/agent/agentSession.ts'
import { ApiError } from '../../lib/remote/index.ts'
import { useStore } from '../../lib/store.ts'
import { useKeepFocus } from './keepFocus.ts'
import { MoveDialog } from './MoveWork.tsx'
import { seesSubagents } from './seesSubagents.ts'
import { canMove } from './sessions.ts'
import { subagentCalls, useSubagentsRead } from './subagentsRead.ts'

export function SuggestedMove({ session }: { session: Pick<AgentSession, 'id' | 'runs' | 'moveSuggestion'> & { mine?: unknown } }) {
  const offer = useSubagentsRead(session.id)?.moveSuggestion
  const run = latestRun(session)
  const mine = useStore(() => seesSubagents(session))
  const [busy, setBusy] = useState(false)
  const [closed, setClosed] = useState(false)
  const line = useRef<HTMLDivElement>(null)
  useKeepFocus(line)
  if (closed || !mine || !canMove() || !offer || offer.id !== session.moveSuggestion || run?.id !== offer.run || run.state !== 'running' || (run.moving && !['canceled', 'refused'].includes(run.moving.state))) return null

  const press = async (dismiss: boolean) => {
    setBusy(true)
    try {
      if (dismiss) {
        await subagentCalls.dismissMove(session.id, offer.id)
        setClosed(true)
        return
      }
      const current = (await subagentCalls.read(session.id)).moveSuggestion
      if (!current || current.id !== offer.id || current.run !== offer.run || !line.current) {
        toast('This suggestion is no longer available.')
        setClosed(true)
        return
      }
      openDialog(close => <MoveDialog session={session.id} run={offer.run} suggestion={current} close={close} onMoved={() => setClosed(true)} />)
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        toast('This suggestion is no longer available.')
        setClosed(true)
        return
      }
      toast('This suggestion is unavailable. Check the chat and try again.', { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="ses-suggest-move" ref={line}>
      <span role="status">{AGENT_NAME[run.agent]} suggests continuing on <strong>{offer.computer}</strong> with {AGENT_NAME[offer.agent]}{offer.model && ` (${offer.model})`}.</span>
      <Button size="sm" disabled={busy} onClick={() => void press(false)}>Move to {offer.computer}…</Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void press(true)}>Not now</Button>
    </div>
  )
}
