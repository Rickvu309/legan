import { useRef, useState } from 'react'
import type { AgentSession, MoveSuggestion } from '../../../../shared/index.ts'
import { Button, openDialog, toast } from '../../design-system/index.ts'
import { AGENT_NAME, latestRun } from '../../lib/agent/agentSession.ts'
import { ApiError } from '../../lib/remote/index.ts'
import { useStore } from '../../lib/store.ts'
import { keepFocus, useKeepFocus } from './keepFocus.ts'
import { MoveDialog } from './MoveWork.tsx'
import { suggestedName } from './movePlaces.ts'
import { moveSign } from './seesSubagents.ts'
import { canMove } from './sessions.ts'
import { subagentCalls, useSubagentsRead } from './subagentsRead.ts'

export function SuggestedMove({ session }: { session: Pick<AgentSession, 'id' | 'runs' | 'moveSuggestion'> & { mine?: unknown } }) {
  const offer = useSubagentsRead(session.id)?.moveSuggestion
  const run = latestRun(session)
  const id = useStore(() => moveSign(session))
  const [closed, setClosed] = useState(false)
  if (closed || !id || !canMove() || !offer || offer.id !== id || run?.id !== offer.run) return null
  return <Suggestion session={session.id} offer={offer} agent={AGENT_NAME[run.agent]} finish={() => setClosed(true)} />
}

function Suggestion({ session, offer, agent, finish }: { session: string; offer: MoveSuggestion; agent: string; finish: () => void }) {
  const computer = useStore(s => suggestedName(offer, s.computers))
  const [busy, setBusy] = useState('')
  const line = useRef<HTMLDivElement>(null)
  useKeepFocus(line)
  const press = async (dismiss: boolean) => {
    if (busy) return
    setBusy(dismiss ? 'Saving your answer…' : 'Checking the suggestion…')
    try {
      if (dismiss) {
        await subagentCalls.dismissMove(session, offer.id)
        toast('Suggestion dismissed.')
        finish()
        return
      }
      const current = (await subagentCalls.read(session)).moveSuggestion
      if (!current || current.id !== offer.id || current.run !== offer.run || !line.current) {
        toast('This suggestion is no longer available.')
        finish()
        return
      }
      const foot = line.current.parentElement
      const moved = () => {
        if (foot) keepFocus(foot)
        finish()
      }
      openDialog(close => <MoveDialog session={session} run={offer.run} suggestion={current} close={close} onMoved={moved} />)
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        toast('This suggestion is no longer available.')
        finish()
        return
      }
      toast('This suggestion is unavailable. Check the chat and try again.', { tone: 'error' })
    } finally {
      setBusy('')
    }
  }
  return (
    <div className="ses-suggest-move" ref={line}>
      <span>{agent} suggests continuing on <strong>{computer}</strong> with {AGENT_NAME[offer.agent]}{offer.model && ` (${offer.model})`}.</span>
      <Button size="sm" disabledReason={busy || undefined} onClick={() => void press(false)}>Move to {computer}…</Button>
      <Button size="sm" variant="ghost" disabledReason={busy || undefined} onClick={() => void press(true)}>Not now</Button>
      <span className="ses-move-progress" role="status">{busy}</span>
    </div>
  )
}
