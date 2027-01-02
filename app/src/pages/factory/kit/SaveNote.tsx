import type { ReactNode } from 'react'
import { Button, Callout, toast, useDelayedPending } from '../../../design-system/index.ts'
import type { DraftCollection } from './kinds.ts'
import type { Edits } from './useEdits.ts'
import './kit.css'

const SLOW_MS = 400

export function SaveNote({ edits }: { edits: Edits }) {
  const { state } = edits.view
  const slow = useDelayedPending(state === 'saving', { delay: SLOW_MS, minDuration: 0 })
  const stuck = state === 'failed' || state === 'blocked' || state === 'clash' || state === 'gone'
  return (
    <span className="fac-save" data-stuck={stuck || undefined}>
      <span role="status">{stuck ? 'Not saved' : slow && state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : ''}</span>
      {state === 'failed' && <Button size="sm" onClick={edits.retry}>Try again</Button>}
    </span>
  )
}

const FIELD: Record<string, string> = { title: 'title', body: 'text', criteria: 'acceptance criteria', requirements: 'linked requirements', outOfScope: 'part about what is out of scope', repository: 'repository', target: 'computer and account', preconditions: 'text under “Before you start”', also: 'second criterion', cases: 'test cases', workOrders: 'linked work orders', archivedAt: 'archive date', completedAt: 'end date', completedBy: 'name of who ended it' }

const listed = new Intl.ListFormat('en', { type: 'conjunction' })

export function SaveProblem<C extends DraftCollection>({ edits, recordKey }: { edits: Edits<C>; recordKey: string }): ReactNode {
  const { state, problem, clashes, mine } = edits.view
  if (state === 'blocked') return <Callout tone="error" size="sm" title="Not saved" role="alert"><p>{problem} Everything you typed is still here.</p></Callout>
  if (state === 'gone') return <Callout tone="error" size="sm" title={`${recordKey} is no longer in this workspace`} role="alert"><p>Your last changes can’t be saved. Copy them before you leave this page.</p></Callout>
  if (state !== 'clash') return null
  const takeTheirs = () => {
    const kept = Object.fromEntries(clashes.map(field => [field, mine[field]])) as Parameters<Edits<C>['edit']>[0]
    edits.takeTheirs()
    toast('Your changes were replaced', { action: 'Undo', onAction: () => edits.edit(kept) })
  }
  return (
    <Callout tone="pending" size="sm" icon="alert" title={`${recordKey} was also changed somewhere else`} role="alert">
      <p>Your {listed.format(clashes.map(field => FIELD[field] ?? field))} can’t be saved until you choose. Keeping yours replaces the other change.</p>
      <div className="fac-callout-acts">
        <Button size="sm" onClick={edits.keepMine}>Keep mine</Button>
        <Button size="sm" onClick={takeTheirs}>Use the other change</Button>
      </div>
    </Callout>
  )
}
