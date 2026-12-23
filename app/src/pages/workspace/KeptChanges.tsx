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

function sentence(ask: Ask): string {
  if (ask.kind === 'taken') return `${quoted(ask.mine['title'] ?? ask.mine['name'])} wasn’t saved, because ${ask.record} was taken before it reached Legan.`
  if (ask.kind === 'gone') return `${nameOf(ask)} was deleted before your change to it was saved.`
  if (ask.kind === 'refused') return `Your change to ${nameOf(ask)} wasn’t saved.`
  if (ask.kind === 'old') return `Your change to ${nameOf(ask)} is over a week old and wasn’t sent.`
  const field = fieldsOf(ask)[0]
  if (!field) return `${nameOf(ask)} changed before your change to it was saved.`
  const { mine, theirs } = pair(ask, field)
  return `${field === 'status' ? `${nameOf(ask)} is now ${theirs}` : `The ${field} is now ${theirs}`}. You had changed it to ${mine} before the page reloaded.`
}

const newer = (ask: Ask) => ask.kind === 'changed' || ask.kind === 'old'

function details(ask: Ask): string {
  if (!newer(ask)) return sentence(ask)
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
      toast(asks.length === 1 ? sentence(asks[0]!) : `${asks.length} changes from before the page reloaded weren’t saved.`, { tone: 'error', replaceKey: 'kept-changes', duration: Infinity, action: 'Review', onAction: () => openDialog(close => <Review close={close} />) })
    }
    seen.current = asks.length
  }, [asks])
  return null
}
