import { useEffect, useRef } from 'react'
import { Button, Dialog, Spinner } from '../design-system/dialog.ts'
import type { AppState } from '../lib/store.ts'
import { toTell, unsentName } from './unsentNames.ts'
import type { Known } from './unsentNames.ts'
import './Leaving.css'

type Leaving = NonNullable<AppState['leaving']>
type Unsaved = Leaving['left'][number]

const NOTHING: Known = { documents: [], issues: [], projects: [] }

function linesOf(left: Unsaved[], known: Known): { key: string; name: string }[] {
  const named = left.flatMap(item => {
    const name = unsentName(item, known)
    return name ? [{ key: `${item.collection} ${item.id} ${item.app ?? ''} ${item.at ?? ''}`, name, at: item.at }] : []
  }).map(({ key, name, at }, _, all) => ({ key, name: at && all.some(other => other.name === name && other.at !== at) ? `${name} at ${new URL(at).host}` : name }))
  const others = left.length - named.length
  if (!others) return named
  const other = named.length ? `${others} other ${others === 1 ? 'change' : 'changes'}` : others === 1 ? 'Another change' : 'Other changes'
  return [...named, { key: 'others', name: other }]
}

function titleOf(leaving: Leaving): string {
  const { state } = leaving
  const left = toTell(leaving.left)
  if (state === 'offline') return 'Legan can’t tell if you’re logged out'
  if (state === 'saving') return left.length ? 'Saving your changes…' : 'Logging out…'
  const count = left.length
  if (left.every(item => item.collection === 'started')) return count === 1 ? '1 new item isn’t created yet' : `${count} new items aren’t created yet`
  if (left.some(item => item.collection === 'started') && left.every(item => ['started', 'unsent'].includes(item.collection))) return `${count} drafts aren’t finished yet`
  if (left.every(item => item.collection === 'unsent')) return count === 1 ? '1 draft isn’t sent yet' : `${count} drafts aren’t sent yet`
  return count === 1 ? '1 change isn’t saved yet' : `${count} changes aren’t saved yet`
}

function askLine(leaving: Leaving): string {
  const { left, reachable } = leaving
  if (!reachable && !left.every(item => item.stuck)) return 'Your changes can’t be saved right now.'
  if (!left.some(item => item.stuck)) return 'You’re logged out as soon as everything is saved.'
  return `Stay logged in to finish ${toTell(leaving.left).length === 1 ? 'it' : 'them'}.`
}

function offlineLine({ pending, endsWithPage }: Leaving) {
  if (!pending) return endsWithPage ? 'Keep this tab open until you’re online again. Some of your changes aren’t kept on this device.' : 'Your changes are kept on this device. Try again when you’re online.'
  const decision = 'If you’re no longer logged in when you open Legan here again within 7 days, the text you agreed to lose is deleted.'
  return endsWithPage ? 'Keep this tab open until you’re online again, because some of your changes aren’t kept on this device. ' + decision : decision + ' If you change it before then, it stays.'
}

export function LeavingDialog({ leaving, known = NOTHING, onStay, onLose }: { leaving: Leaving; known?: Known; onStay: () => void; onLose: () => void }) {
  const stay = useRef<HTMLButtonElement>(null)
  const { state } = leaving
  useEffect(() => { if (state === 'asking' || state === 'offline') stay.current?.focus() }, [state])
  const ending = state === 'saving' && !leaving.left.length
  const back = () => { if (!ending) onStay() }
  return (
    <Dialog onClose={back} width={440} title={titleOf(leaving)} className="log-out" role={state === 'asking' ? 'alertdialog' : 'dialog'} initialFocus={stay}
      footer={!ending && <>
        {state === 'asking' && <Button kind="danger" onClick={onLose}>{toTell(leaving.left).length === 1 ? 'Log out and lose it' : 'Log out and lose them'}</Button>}
        <Button ref={stay} kind={state === 'saving' ? 'ghost' : 'primary'} onClick={back}>{state === 'asking' ? 'Stay logged in' : state === 'offline' ? 'OK' : 'Cancel'}</Button>
      </>}>
      <div className="dialog-body" aria-live="polite">
        {state === 'saving' && <Spinner />}
        {state === 'offline' && <p>{offlineLine(leaving)}</p>}
        {state === 'asking' && <>
          {leaving.changed && <p>Some of your text changed, so nothing was deleted yet. This is what you’d lose now.</p>}
          <ul className="log-out-names" tabIndex={0} aria-label="What you’d lose">{linesOf(toTell(leaving.left), known).map(({ key, name }) => <li key={key}>{name}</li>)}</ul>
          <p>{askLine(leaving)}</p>
        </>}
      </div>
    </Dialog>
  )
}
