import { useEffect, useRef } from 'react'
import { Button, Dialog, SettingsCard, SettingsRow, openDialog, statusLabel, toast } from '../../design-system/index.ts'
import { issueIdSource } from '../../lib/issueFields.ts'
import { remote } from '../../lib/remote/index.ts'
import { getState, uid, update, useStore } from '../../lib/store.ts'
import type { AppState } from '../../lib/store.ts'
import { projectStatus } from './common.tsx'

type Ask = NonNullable<AppState['askedChanges']>[number]

const NONE: Ask[] = []

const quoted = (text: unknown) => `“${String(text ?? '').trim() || 'Untitled'}”`
const nameOf = ({ mine, theirs, record }: Ask) => {
  const name = theirs?.['title'] ?? theirs?.['name'] ?? mine['title'] ?? mine['name']
  return name ? quoted(name) : record
}
const fieldsOf = (ask: Ask) => Object.keys(ask.mine).filter(field => ['title', 'name', 'status'].includes(field))

function valueOf(ask: Ask, field: string, value: unknown): string {
  if (field !== 'status') return quoted(value)
  return ask.collection === 'projects' ? projectStatus(value as string).label : statusLabel(value as string) ?? String(value)
}

const pair = (ask: Ask, field: string) => ({ mine: valueOf(ask, field, ask.mine[field]), theirs: valueOf(ask, field, ask.theirs?.[field]) })

const NOT_SAVED: Record<string, Record<string, (id: string) => string>> = {
  issues: { title: id => `Title of ${id} wasn’t saved`, status: id => `Status of ${id} wasn’t saved` },
  projects: { name: () => 'Project name wasn’t saved', status: () => 'Project status wasn’t saved' },
  documents: { title: () => 'Document title wasn’t saved' },
}
const NOT_CREATED: Record<string, string> = { issues: 'New issue wasn’t saved', projects: 'New project wasn’t saved', documents: 'New document wasn’t saved' }

function notice(asks: Ask[]): string {
  const [ask] = asks
  if (!ask || asks.length > 1) return `${asks.length} changes weren’t saved`
  if (ask.kind === 'taken') return NOT_CREATED[ask.collection] ?? 'Your change wasn’t saved'
  const [field, ...others] = fieldsOf(ask)
  if (others.length) return 'Your changes weren’t saved'
  return NOT_SAVED[ask.collection]?.[field ?? '']?.(ask.record) ?? 'Your change wasn’t saved'
}

const newer = (ask: Ask) => ask.kind === 'changed' || ask.kind === 'old'

function details(ask: Ask): string {
  if (ask.kind === 'taken') return ask.collection === 'issues' ? `Another issue already uses ${ask.record}.` : 'Another item already uses its address.'
  if (ask.kind === 'gone') return 'Deleted before your change was saved.'
  if (ask.kind === 'refused') return 'Legan couldn’t save this. Make the change again.'
  return fieldsOf(ask).map(field => {
    const { mine, theirs } = pair(ask, field)
    return `Now ${theirs}. Yours was ${mine}.`
  }).join(' ')
}

function labelOf(ask: Ask): string {
  if (!newer(ask)) return ask.kind === 'taken' ? quoted(ask.mine['title'] ?? ask.mine['name']) : nameOf(ask)
  const field = fieldsOf(ask)[0]
  if (field === 'status') return `Status of ${nameOf(ask)}`
  return `${field === 'name' ? 'Name' : 'Title'}${ask.collection === 'issues' ? ` of ${ask.record}` : ''}`
}

function answer(ask: Ask, use: boolean) {
  const id = !use || ask.kind !== 'taken' ? undefined : ask.collection === 'issues' ? issueIdSource(getState())(ask.mine['team'] as string) : uid('p')
  update(s => ({ askedChanges: s.askedChanges?.filter(x => x.id !== ask.id) ?? [] }))
  remote()?.answerKept(ask.id, use, id)
}

function Review({ close }: { close: () => void }) {
  const asks = useStore(s => s.askedChanges) ?? NONE
  useEffect(() => { if (!asks.length) close() }, [asks.length, close])
  return (
    <Dialog onClose={close} width={600} title="Changes that weren’t saved">
      <div className="dialog-body">
        <SettingsCard>
          {asks.map(ask => {
            const label = labelOf(ask)
            const choice = (text: string, use: boolean, quiet = false) => (
              <Button size="sm" {...(quiet && { kind: 'ghost' as const })} aria-label={`${text}: ${label}`} onClick={() => answer(ask, use)}>{text}</Button>
            )
            return (
              <SettingsRow key={ask.id} label={label} description={details(ask)} control={ask.kind === 'gone' || ask.kind === 'refused'
                ? choice('Dismiss', false)
                : <>
                    {choice(ask.kind === 'taken' ? 'Discard' : 'Keep current', false, true)}
                    {choice(ask.kind === 'taken' ? 'Create as new' : 'Use mine', true)}
                  </>} />
            )
          })}
        </SettingsCard>
      </div>
    </Dialog>
  )
}

export function KeptChanges() {
  const asks = useStore(s => s.askedChanges) ?? NONE
  const seen = useRef(0)
  useEffect(() => {
    if (asks.length > seen.current) {
      toast(notice(asks), { tone: 'error', replaceKey: 'kept-changes', duration: Infinity, action: 'Review', onAction: () => openDialog(close => <Review close={close} />) })
    }
    seen.current = asks.length
  }, [asks])
  return null
}
