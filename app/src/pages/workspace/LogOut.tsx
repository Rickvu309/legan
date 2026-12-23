import { useEffect, useRef } from 'react'
import { Button, Dialog, Spinner, openDialog } from '../../design-system/index.ts'
import { signOut } from '../../lib/remote/index.ts'
import { getState, useStore } from '../../lib/store.ts'
import type { AppState } from '../../lib/store.ts'
import './LogOut.css'

type Leaving = NonNullable<AppState['leaving']>
type Unsaved = Leaving['left'][number]

const SHOWN = 5
const quoted = (text: unknown) => `“${String(text ?? '').trim() || 'Untitled'}”`

function nameOf({ collection, id }: Unsaved): string | null {
  const { documents, issues, projects } = getState()
  if (collection === 'documents') return quoted(documents.find(d => d.id === id)?.title)
  if (collection === 'issues') return `${id} ${issues.find(i => i.id === id)?.title ?? ''}`.trim()
  if (collection === 'projects') return quoted(projects.find(p => p.id === id)?.name)
  if (collection === 'messages') return 'A message to Legan'
  if (collection === 'unsent') return /^comment:/.test(id) ? `A comment on ${id.slice(8)}` : /^reply:/.test(id) ? 'A reply to a comment' : /^(work$|session:|attempt:)/.test(id) ? 'A message to Legan' : 'A review'
  if (collection === 'stops') return 'A stop for a run'
  if (collection === 'tabs') return 'Changes in another tab'
  return null
}

function namesOf(left: Unsaved[]): string[] {
  const named = left.flatMap(item => nameOf(item) ?? [])
  const other = left.some(item => nameOf(item) === null)
  const all = [...named, ...(other ? ['Other changes'] : [])]
  return all.length > SHOWN ? [...all.slice(0, SHOWN - 1), `${all.length - SHOWN + 1} more`] : all
}

function startedRecord(): boolean {
  const { composerDrafts, issueDrafts } = getState()
  return Object.keys(issueDrafts ?? {}).length > 0 || Object.keys(composerDrafts ?? {}).some(key => key.startsWith('factory:new:'))
}

const countOf = (left: Unsaved[]): number => (namesOf(left).length > 1 ? left.length : 1)

function titleOf({ state, left }: Leaving): string {
  if (state === 'offline') return 'You can’t log out while offline'
  if (state === 'saving') return left.length ? 'Saving your changes…' : 'Logging out…'
  const count = countOf(left)
  if (left.every(item => item.collection === 'unsent')) return count === 1 ? '1 draft isn’t sent yet' : `${count} drafts aren’t sent yet`
  return count === 1 ? '1 change isn’t saved yet' : `${count} changes aren’t saved yet`
}

function askLine({ left, reachable }: Leaving): string {
  if (!reachable && !left.every(item => item.stuck)) return 'Your changes can’t be saved right now.'
  const started = startedRecord()
  if (!left.every(item => item.stuck)) return started ? 'You’re logged out once saved, and the new item you started is removed.' : 'You’re logged out as soon as everything is saved.'
  if (started) return 'Logging out also removes the new item you started.'
  return `Stay logged in to finish ${countOf(left) === 1 ? 'it' : 'them'}.`
}

function LogOutDialog({ close }: { close: () => void }) {
  const leaving = useStore(s => s.leaving)
  const stay = useRef<HTMLButtonElement>(null)
  const gone = !leaving
  useEffect(() => { if (gone) close() }, [gone, close])
  const state = leaving?.state
  useEffect(() => { if (state === 'asking' || state === 'offline') stay.current?.focus() }, [state])
  if (!leaving) return null
  const ending = state === 'saving' && !leaving.left.length
  const back = () => { if (!ending) void signOut('stay') }
  return (
    <Dialog onClose={back} width={440} title={titleOf(leaving)} className="log-out" role={state === 'asking' ? 'alertdialog' : 'dialog'} initialFocus={stay}
      footer={!ending && <>
        {state === 'asking' && <Button kind="danger" onClick={() => void signOut('lose')}>{countOf(leaving.left) === 1 ? 'Log out and lose it' : 'Log out and lose them'}</Button>}
        <Button ref={stay} kind={state === 'saving' ? 'ghost' : 'primary'} onClick={back}>{state === 'asking' ? 'Stay logged in' : state === 'offline' ? 'OK' : 'Cancel'}</Button>
      </>}>
      <div className="dialog-body" aria-live="polite">
        {state === 'saving' && <Spinner />}
        {state === 'offline' && <p>Your changes are kept on this device.</p>}
        {state === 'asking' && <>
          <ul className="log-out-names">{namesOf(leaving.left).map((name, i) => <li key={i}>{name}</li>)}</ul>
          <p>{askLine(leaving)}</p>
        </>}
      </div>
    </Dialog>
  )
}

export function LogOutHost() {
  const leaving = useStore(s => !!s.leaving)
  useEffect(() => {
    if (!leaving) return
    const root = document.documentElement
    const title = document.title
    root.dataset['leaving'] = ''
    document.title = 'Legan'
    openDialog(close => <LogOutDialog close={close} />)
    return () => {
      delete root.dataset['leaving']
      document.title = title
    }
  }, [leaving])
  return null
}
