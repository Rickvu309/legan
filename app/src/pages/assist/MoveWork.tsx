import { useState } from 'react'
import type { AgentSession, MoveSuggestion } from '../../../../shared/index.ts'
import { Button, Callout, Dialog, Field, Select, openDialog, toast } from '../../design-system/index.ts'
import { AGENT_NAME } from '../../lib/agent/agentSession.ts'
import { useAccounts } from '../../lib/accounts/accounts.ts'
import { isOwnChat } from '../../lib/rights/rights.ts'
import { useStore } from '../../lib/store.ts'
import { keepFocus } from './keepFocus.ts'
import { atComputer, destinationOf, firstDestination, mayHaveActed, movePlaces, subagentsLine, whyNoPlace } from './movePlaces.ts'
import { canMove, cancelMove, moveWork } from './sessions.ts'
import { stillWorks, subagentsOf } from './subagents.ts'

type Asked = { session: string; run: string; activities?: AgentSession['activities'] | undefined }

function usePlaces(run: string) {
  const record = useStore(s => s.agentRuns?.find(one => one.id === run))
  const accounts = useAccounts()
  const computers = useStore(s => s.computers)
  const agentAccounts = useStore(s => s.agentAccounts)
  const aiSources = useStore(s => s.aiSources)
  return { record, computers, aiSources, places: movePlaces(record, accounts, { computers, agentAccounts, aiSources }), from: computers?.find(({ id }) => id === record?.machine) }
}

export function MoveWork({ session, run, activities }: Asked) {
  const { places } = usePlaces(run)
  const isMine = useStore(s => isOwnChat(s.agentSessions.find(({ id }) => id === session), s))
  if (!places.length || !isMine || !canMove()) return null
  return <Button size="sm" onClick={event => {
    const button = event.currentTarget
    openDialog(close => <MoveDialog session={session} run={run} activities={activities} close={close} onMoved={() => keepFocus(button)} />)
  }}>Move to another computer</Button>
}

export function MoveDialog({ session, run, activities, suggestion, close, onMoved }: Asked & { suggestion?: MoveSuggestion; close: () => void; onMoved: () => void }) {
  const { record, computers, aiSources, places, from } = usePlaces(run)
  const stored = useStore(s => s.agentSessions.find(({ id }) => id === session)?.activities)
  const working = useStore(s => subagentsOf(s.agentSessions, session).filter(one => stillWorks(one)).length)
  const [choice, setChoice] = useState(firstDestination(places, record?.choice?.source, suggestion))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const destination = destinationOf(places, choice, { computers, aiSources })
  const { place, account, models } = destination ?? {}
  const options = places.map(({ id, name }) => ({ value: id, label: name }))
  const choose = (value: string) => setChoice(atComputer(places.find(one => one.id === value), choice?.preferred))
  const old = from?.name ?? 'its computer'
  const isGone = record?.state === 'lost'
  const send = () => {
    if (!destination) return
    setBusy(true)
    setError('')
    moveWork(run, destination.pick).then(() => { onMoved(); close() }, (problem: { message?: string }) => {
      setBusy(false)
      setError(problem.message ?? 'Legan couldn’t move this. Try again.')
    })
  }
  return (
    <Dialog title="Move to another computer" width={520} onClose={close}
      footer={places.length ? <><Button kind="ghost" onClick={close}>{suggestion ? 'Cancel' : 'Not now'}</Button><Button kind="primary" disabled={busy || !place} onClick={send}>{busy ? 'Moving…' : place ? `Move to ${place.name}` : 'Move'}</Button></> : <Button onClick={close}>Close</Button>}>
      <div className="dialog-body ses-move">
        {choice && place && account && models ? <>
          <div className="ses-move-to">
            <Field label="Computer"><Select variant="field" value={place.id} onChange={choose} options={options} /></Field>
            <Field label="Agent and account"><Select variant="field" value={account.value} onChange={value => setChoice(atComputer(place, value))} options={place.accounts.map(({ value, label }) => ({ value, label }))} /></Field>
            {models.length > 0 && <Field label="Model"><Select variant="field" value={choice.model} onChange={model => setChoice({ ...choice, model, suggested: false })} options={[{ value: '', label: 'Your usual model' }, ...models.map(({ value, label }) => ({ value, label }))]} /></Field>}
          </div>
          <p>{isGone ? `${old} is out of reach. ${AGENT_NAME[account.agent]} goes on at ${place.name} now. If the agent on ${old} is still working, Legan doesn’t use what it does, and stops it when ${old} is back.` : `Legan stops this on ${old}. Then ${AGENT_NAME[account.agent]} goes on with it at ${place.name}.`}</p>
          {working > 0 && <p>{subagentsLine(working, place.name)}</p>}
          <dl>
            <dt>Goes along</dt><dd>The messages, the files saved in this chat, and what Legan has written so far.</dd>
            <dt>Stays on {old}</dt><dd>What the agent remembers of its steps, and files that aren’t saved in this chat yet.</dd>
          </dl>
          {(isGone || mayHaveActed(activities ?? stored ?? [], run)) && <Callout size="sm" tone="pending" icon="alert" title="Check what it already did"><p>{isGone ? 'Legan can’t see what it did after contact was lost.' : 'It ran commands or used connected tools.'} If it sent or posted something, that stays done. The agent is told to check before it does it again.</p></Callout>}
        </> : places.length ? <>
          <p role="status">{choice?.suggested ? 'What the agent suggested isn’t available now.' : 'Your choice isn’t available any more.'} Choose where this goes on.</p>
          <Field label="Computer"><Select variant="field" value="" onChange={choose} options={[{ value: '', label: 'Choose a computer' }, ...options]} /></Field>
        </> : <p role="status">{whyNoPlace(record)}</p>}
        {error && <p className="ses-end-refused" role="alert">{error}</p>}
      </div>
    </Dialog>
  )
}

export function CancelMove({ run, moveId }: { run: string; moveId: string | undefined }) {
  const [busy, setBusy] = useState(false)
  const cancel = () => {
    setBusy(true)
    cancelMove(run, moveId).catch((problem: { message?: string }) => toast(problem.message ?? 'Legan couldn’t cancel this. Try again.', { tone: 'error' })).finally(() => setBusy(false))
  }
  return <Button size="sm" disabled={busy} onClick={cancel}>Cancel the move</Button>
}
