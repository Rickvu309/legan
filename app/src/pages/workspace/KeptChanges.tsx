import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { Button, Dialog, SettingsCard, SettingsRow, copyWithToast, openDialog, priorityLabel, statusLabel, toast } from '../../design-system/index.ts'
import { dueFields, dueISO, issueIdSource } from '../../lib/issueFields.ts'
import { onConflict, remote } from '../../lib/remote/index.ts'
import { markTold } from '../../lib/told/told.ts'
import { useNavigationLabel } from '../../lib/presentation.ts'
import { getState, uid, update, useStore } from '../../lib/store.ts'
import type { AppState } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { projectStatus } from './common.tsx'
import { whyNotMine } from './keptAnswer.ts'
import { excerpt, quoted } from './excerpt.ts'
import { ownerNotice } from './ownerNotice.ts'
import { refusedNotice, refusedTogether, type Refused } from './refused.ts'

type Ask = NonNullable<AppState['askedChanges']>[number]

const NONE: Ask[] = []

let refused: readonly Refused[] = []
const sentences = new Map<string, string>()
const sentenceFor = (ask: Ask | undefined) => (ask?.kind === 'refused' ? sentences.get(ask.collection + ':' + ask.record) : undefined)
const watchers = new Set<() => void>()
const setRefused = (next: readonly Refused[]) => {
  refused = next
  for (const fn of watchers) fn()
}
const watch = (fn: () => void) => {
  watchers.add(fn)
  return () => { watchers.delete(fn) }
}
const useRefused = () => useSyncExternalStore(watch, () => refused)
const without = ({ id }: Refused) => setRefused(refused.filter(one => one.id !== id))

const nameOf = ({ mine, theirs, record }: Ask) => {
  const name = theirs?.['title'] ?? theirs?.['name'] ?? mine['title'] ?? mine['name']
  return name ? quoted(name) : record
}
const FIELDS: Record<string, string> = { title: 'Title', name: 'Name', summary: 'Summary', status: 'Status', description: 'Description', priority: 'Priority', assignee: 'Assignee', project: 'Project', dueDate: 'Due date' }
const fieldsOf = (ask: Ask) => Object.keys(ask.mine).filter(field => field in FIELDS)

function projectOf(id: unknown, unknown: string): string {
  if (!id) return 'no project'
  const name = getState().projects.find(project => project.id === id)?.name
  return name ? quoted(name) : unknown
}

const dueOf = (side: Ask['theirs'] | undefined): string => dueFields(dueISO(side)).due ?? 'no due date'

function valueOf(ask: Ask, field: string, value: unknown, other: unknown): string {
  if (field === 'description' || field === 'summary') return excerpt(value, other)
  if (field === 'priority') return priorityLabel(String(value ?? 'none'))
  if (field === 'assignee') return value ? getState().people.find(person => person.id === value)?.name ?? 'someone else' : 'no assignee'
  if (field !== 'status') return quoted(value)
  return ask.collection === 'projects' ? projectStatus(value as string).label : statusLabel(value as string) ?? String(value)
}

const pair = (ask: Ask, field: string) => {
  const [mine, theirs] = [ask.mine[field], ask.theirs?.[field]]
  if (field === 'dueDate') return { mine: dueOf(ask.mine), theirs: dueOf(ask.theirs) }
  if (field === 'project') return { mine: projectOf(mine, 'a project you can’t open now'), theirs: projectOf(theirs, 'a project you can’t open') }
  return { mine: valueOf(ask, field, mine, theirs), theirs: valueOf(ask, field, theirs, mine) }
}

const NOT_SAVED: Record<string, Record<string, (id: string) => string>> = {
  issues: { title: id => `Title of ${id} wasn’t saved`, status: id => `Status of ${id} wasn’t saved`, description: () => 'Description wasn’t saved', priority: id => `Priority of ${id} wasn’t saved`, assignee: id => `Assignee of ${id} wasn’t saved`, project: id => `Project of ${id} wasn’t saved`, dueDate: id => `Due date of ${id} wasn’t saved` },
  projects: { name: () => 'Project name wasn’t saved', summary: () => 'Project summary wasn’t saved', status: () => 'Project status wasn’t saved' },
  factoryPhases: { name: () => 'Phase name wasn’t saved' },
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
  if (ask.kind === 'refused') return sentenceFor(ask) ?? 'Legan couldn’t save this. Make the change again.'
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
  const problem = use && whyNotMine(ask, getState().factoryPhases ?? [])
  if (problem) return void toast(problem, { tone: 'error' })
  const taken = ask.kind === 'taken' && ask.collection === 'issues'
  const ids = new Map<string, string | null>(taken ? [[ask.record, null]] : [])
  const id = !use || ask.kind !== 'taken' ? undefined : taken ? numbering(ids) : uid('p')
  update(s => ({ askedChanges: s.askedChanges?.filter(x => x.id !== ask.id) ?? [] }))
  remote()?.answerKept(ask.id, use, id)
  if (ids.size) actions.issuesMoved?.(ids)
}

function Review({ close }: { close: () => void }) {
  const asks = useStore(s => s.askedChanges) ?? NONE
  const lost = useRefused()
  const t = useNavigationLabel()
  const left = asks.length + lost.length
  const body = useRef<HTMLDivElement>(null)
  const at = useRef(0)
  const rows = () => [...body.current?.querySelectorAll('.setlist-row') ?? []]
  useEffect(() => { if (!left) close() }, [left, close])
  useLayoutEffect(() => {
    if (document.activeElement === document.body) rows()[Math.min(at.current, left - 1)]?.querySelector('button')?.focus()
  }, [asks, lost, left])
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
              <SettingsRow key={ask.id} label={label} description={t(details(ask))} control={ask.kind === 'gone' || ask.kind === 'refused'
                ? <>
                    {ask.said && wordsOf(ask).text && <Button size="sm" kind="ghost" aria-label={`Copy text: ${label}`} onClick={() => copyWithToast(wordsOf(ask).text, 'Comment copied')}>{t('Copy text')}</Button>}
                    {choice('Dismiss', false)}
                  </>
                : <>
                    {choice(ask.kind === 'taken' ? 'Discard' : 'Keep current', false, true)}
                    {choice(ask.kind === 'taken' ? 'Create as new' : 'Use mine', true)}
                  </>} />
            )
          })}
          {lost.map(one => {
            const label = one.name ? quoted(one.name) : 'Your change'
            return (
              <SettingsRow key={one.id} label={label} description={[t(one.message || 'Your change wasn’t saved.'), one.text && one.text !== one.name && `Yours was ${ended(excerpt(one.text, ''))}`].filter(Boolean).join(' ')} control={<>
                {one.text && <Button size="sm" kind="ghost" aria-label={`${t('Copy text')}: ${label}`} onClick={() => copyWithToast(one.text, 'Text copied')}>{t('Copy text')}</Button>}
                <Button size="sm" aria-label={`Dismiss: ${label}`} onClick={() => without(one)}>Dismiss</Button>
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
  const t = useNavigationLabel()
  const say = useRef(t)
  say.current = t
  const seen = useRef(0)
  useEffect(() => {
    let batch: Parameters<typeof refusedTogether>[0][number][] = []
    return remote()?.onRefused((change, _reason, info) => {
      const key = change.collection + ':' + change.id
      if (info.message) sentences.set(key, info.message)
      else sentences.delete(key)
      if (!getState().workspace.isShared && !info.message) return
      markTold(change)
      batch.push({ change, info })
      if (batch.length > 1) return
      setTimeout(() => {
        const news = refusedTogether(batch)
        batch = []
        if (!news.length) return
        const ids = new Set(news.map(one => one.id))
        setRefused([...refused.filter(one => one.text && !ids.has(one.id)), ...news])
        const [only, ...others] = refused
        const single = !others.length && !getState().askedChanges?.length ? only : undefined
        const count = refused.length + (getState().askedChanges?.length ?? 0)
        toast(say.current(refusedNotice(count, single)).replace('<n>', String(count)), {
          tone: 'error', replaceKey: 'kept-changes',
          ...(single && !single.text ? {} : single && !single.message
            ? { duration: Infinity, action: say.current('Copy text'), onAction: () => void copyWithToast(single.text, 'Text copied').then(copied => { if (copied) without(single) }) }
            : { duration: Infinity, action: say.current('Review'), onAction: () => openDialog(close => <Review close={close} />) }),
        })
      }, 0)
    })
  }, [])
  useEffect(() => onConflict('documents', ({ mine, server }) => {
    if (mine.op === 'patch' && 'owner' in mine.data) toast(ownerNotice(mine.data['owner'], server?.data?.['owner'], getState().people), { tone: 'error', replaceKey: 'document-owner' })
  }), [])
  useEffect(() => {
    if (asks.length > seen.current) {
      const sentence = asks.length === 1 && sentenceFor(asks[0])
      toast(sentence ? say.current(sentence) : notice(asks), { tone: 'error', replaceKey: 'kept-changes', duration: Infinity, action: say.current('Review'), onAction: () => openDialog(close => <Review close={close} />) })
    }
    seen.current = asks.length
  }, [asks])
  return null
}
