import { useEffect, useLayoutEffect, useRef } from 'react'
import { Button, Dialog, SettingsCard, SettingsRow, copyWithToast, openDialog, priorityLabel, statusLabel, toast } from '../../design-system/index.ts'
import { issueIdSource } from '../../lib/issueFields.ts'
import { onConflict, remote } from '../../lib/remote/index.ts'
import { getState, uid, update, useStore } from '../../lib/store.ts'
import type { AppState } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { projectStatus } from './common.tsx'
import { ownerNotice } from './ownerNotice.ts'

type Ask = NonNullable<AppState['askedChanges']>[number]

const NONE: Ask[] = []

const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/
const inItsOwnDirection = (text: string) => (RIGHT_TO_LEFT.test(text) ? `\u2068${text}\u2069` : text)
const quoted = (text: unknown) => `“${inItsOwnDirection(String(text ?? '').trim()) || 'Untitled'}”`
const nameOf = ({ mine, theirs, record }: Ask) => {
  const name = theirs?.['title'] ?? theirs?.['name'] ?? mine['title'] ?? mine['name']
  return name ? quoted(name) : record
}
const FIELDS: Record<string, string> = { title: 'Title', name: 'Name', status: 'Status', description: 'Description', priority: 'Priority', assignee: 'Assignee' }
const fieldsOf = (ask: Ask) => Object.keys(ask.mine).filter(field => field in FIELDS)

const SHOWN = 140
const BEFORE = 40

const whole = (text: string, at: number) => (/[\uDC00-\uDFFF]/.test(text[at] ?? '') ? at - 1 : at)

function excerpt(value: unknown, other: unknown): string {
  const [text, against] = [value, other].map(one => String(one ?? '').replace(/\s+/g, ' ').trim()) as [string, string]
  if (!text) return 'empty'
  if (text.length <= SHOWN) return quoted(text)
  let differs = 0
  while (differs < text.length && text[differs] === against[differs]) differs++
  const from = Math.max(0, Math.min(differs - BEFORE, text.length - SHOWN))
  const word = text.indexOf(' ', from) + 1
  const start = !from ? 0 : word && word <= differs ? word : whole(text, from)
  const space = text.lastIndexOf(' ', start + SHOWN)
  const end = start + SHOWN >= text.length ? text.length : space > Math.max(differs, start + BEFORE) ? space : whole(text, start + SHOWN)
  return quoted(`${start ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`)
}

function valueOf(ask: Ask, field: string, value: unknown, other: unknown): string {
  if (field === 'description') return excerpt(value, other)
  if (field === 'priority') return priorityLabel(String(value ?? 'none'))
  if (field === 'assignee') return value ? getState().people.find(person => person.id === value)?.name ?? 'someone else' : 'no assignee'
  if (field !== 'status') return quoted(value)
  return ask.collection === 'projects' ? projectStatus(value as string).label : statusLabel(value as string) ?? String(value)
}

const pair = (ask: Ask, field: string) => {
  const [mine, theirs] = [ask.mine[field], ask.theirs?.[field]]
  return { mine: valueOf(ask, field, mine, theirs), theirs: valueOf(ask, field, theirs, mine) }
}

const NOT_SAVED: Record<string, Record<string, (id: string) => string>> = {
  issues: { title: id => `Title of ${id} wasn’t saved`, status: id => `Status of ${id} wasn’t saved`, description: () => 'Description wasn’t saved', priority: id => `Priority of ${id} wasn’t saved`, assignee: id => `Assignee of ${id} wasn’t saved` },
  projects: { name: () => 'Project name wasn’t saved', status: () => 'Project status wasn’t saved' },
  documents: { title: () => 'Document title wasn’t saved' },
}
const NOT_CREATED: Record<string, string> = { issues: 'New issue wasn’t saved', projects: 'New project wasn’t saved', documents: 'New document wasn’t saved' }

const WHY = {
  long: 'The comments on this issue are too long to add more.',
  deleted: 'The comment was deleted before your edit was saved.',
  edited: 'The comment was edited somewhere else before your edit was saved.',
  other: 'Legan couldn’t save this.',
}

function wordsOf(ask: Ask): { text: string; files: string } {
  const [entry] = (ask.mine['value'] ?? []) as { text?: string; files?: string }[]
  return { text: entry?.text ?? '', files: entry?.files ?? '' }
}

function notice(asks: Ask[]): string {
  const [ask] = asks
  if (!ask || asks.length > 1) return `${asks.length} changes weren’t saved`
  if (ask.said) return ask.said.what === 'edit' ? 'Your edit wasn’t saved' : 'Your comment wasn’t saved'
  if (ask.kind === 'taken') return NOT_CREATED[ask.collection] ?? 'Your change wasn’t saved'
  const [field, ...others] = fieldsOf(ask)
  if (others.length) return 'Your changes weren’t saved'
  return NOT_SAVED[ask.collection]?.[field ?? '']?.(ask.record) ?? 'Your change wasn’t saved'
}

const ended = (text: string) => (/[.!?…]\u2069?”$/.test(text) ? text : `${text}.`)

const newer = (ask: Ask) => ask.kind === 'changed' || ask.kind === 'old'

function staysIn({ stays }: Ask): string {
  if (!stays) return ''
  const { issues, documents } = stays
  const parts = [
    issues.length === 1 ? `sub-issue ${issues[0]}` : issues.length ? `${issues.length} sub-issues` : '',
    documents === 1 ? 'document' : documents ? `${documents} documents` : '',
  ].filter(Boolean)
  return parts.length ? `If you discard it, its ${parts.join(' and ')} will stay.` : ''
}

function details(ask: Ask): string {
  if (ask.said) {
    const { text, files } = wordsOf(ask)
    return [WHY[ask.said.why], text || files ? `Yours was ${ended(excerpt(text || files, ''))}` : ''].filter(Boolean).join(' ')
  }
  if (ask.kind === 'taken' && ask.collection === 'issues') return [ask.theirs ? `Another issue already uses ${ask.record}.` : `${ask.record} was already used.`, staysIn(ask)].filter(Boolean).join(' ')
  if (ask.kind === 'taken') return 'Another item already uses its address.'
  if (ask.kind === 'gone') return 'Deleted before your change was saved.'
  if (ask.kind === 'refused') return 'Legan couldn’t save this. Make the change again.'
  return fieldsOf(ask).map(field => {
    const { mine, theirs } = pair(ask, field)
    return `Now ${ended(theirs)} Yours was ${ended(mine)}`
  }).join(' ')
}

function labelOf(ask: Ask): string {
  if (ask.said) return `Comment on ${ask.record}`
  if (!newer(ask)) return ask.kind === 'taken' ? quoted(ask.mine['title'] ?? ask.mine['name']) : nameOf(ask)
  const field = fieldsOf(ask)[0]
  if (field && !['title', 'name'].includes(field)) return `${FIELDS[field]} of ${nameOf(ask)}`
  return `${field === 'name' ? 'Name' : 'Title'}${ask.collection === 'issues' ? ` of ${ask.record}` : ''}`
}

function numbering(ids: Map<string, string | null>) {
  const next = issueIdSource(getState())
  return (team: string | null, from: string) => {
    const number = next(team)
    ids.set(from, number)
    return number
  }
}

function answer(ask: Ask, use: boolean) {
  const taken = ask.kind === 'taken' && ask.collection === 'issues'
  const ids = new Map<string, string | null>(taken ? [[ask.record, null]] : [])
  const id = !use || ask.kind !== 'taken' ? undefined : taken ? numbering(ids) : uid('p')
  update(s => ({ askedChanges: s.askedChanges?.filter(x => x.id !== ask.id) ?? [] }))
  remote()?.answerKept(ask.id, use, id)
  if (ids.size) actions.issuesMoved?.(ids)
}

function Review({ close }: { close: () => void }) {
  const asks = useStore(s => s.askedChanges) ?? NONE
  const body = useRef<HTMLDivElement>(null)
  const at = useRef(0)
  const rows = () => [...body.current?.querySelectorAll('.setlist-row') ?? []]
  useEffect(() => { if (!asks.length) close() }, [asks.length, close])
  useLayoutEffect(() => {
    if (document.activeElement === document.body) rows()[Math.min(at.current, asks.length - 1)]?.querySelector('button')?.focus()
  }, [asks])
  return (
    <Dialog onClose={close} width={600} title="Changes that weren’t saved">
      <div ref={body} className="dialog-body" onFocus={e => { at.current = rows().findIndex(row => row.contains(e.target)) }}
        onKeyDown={e => { if (e.key === 'Enter' && e.repeat) e.preventDefault() }}>
        <SettingsCard>
          {asks.map(ask => {
            const label = labelOf(ask)
            const choice = (text: string, use: boolean, quiet = false) => (
              <Button size="sm" {...(quiet && { kind: 'ghost' as const })} aria-label={`${text}: ${label}`} onClick={() => answer(ask, use)}>{text}</Button>
            )
            return (
              <SettingsRow key={ask.id} label={label} description={details(ask)} control={ask.kind === 'gone' || ask.kind === 'refused'
                ? <>
                    {ask.said && wordsOf(ask).text && <Button size="sm" kind="ghost" aria-label={`Copy text: ${label}`} onClick={() => copyWithToast(wordsOf(ask).text, 'Comment copied')}>Copy text</Button>}
                    {choice('Dismiss', false)}
                  </>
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
  useEffect(() => onConflict('documents', ({ mine, server }) => {
    if (mine.op === 'patch' && 'owner' in mine.data) toast(ownerNotice(mine.data['owner'], server?.data?.['owner'], getState().people), { tone: 'error', replaceKey: 'document-owner' })
  }), [])
  useEffect(() => {
    if (asks.length > seen.current) {
      toast(notice(asks), { tone: 'error', replaceKey: 'kept-changes', duration: Infinity, action: 'Review', onAction: () => openDialog(close => <Review close={close} />) })
    }
    seen.current = asks.length
  }, [asks])
  return null
}
