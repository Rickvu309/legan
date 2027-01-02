import { useEffect, useMemo, useRef, useState } from 'react'
import type { DecideAsk, DecideResult, FactoryKind, FactorySuggestion } from '../../../../../shared/index.ts'
import { Button, Icon, IconButton, openDialog, toast } from '../../../design-system/index.ts'
import { newRequestId } from '../../../lib/remote/index.ts'
import { otherAddress } from '../../../lib/places/places.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { outdated } from '../caseLinks.ts'
import { contentMark } from '../mark.ts'
import { KINDS, listPath, recordPath } from '../kit/kinds.ts'
import { isRefusal, refusalOf } from '../kit/refusal.ts'
import { decide, undo } from './decide.ts'
import { NewRecordDialog } from './NewRecordDialog.tsx'
import { ICON } from './recordIcon.ts'
import { openChanges } from './rows.ts'
import { COLLECTION, openCount, useNewSuggestions } from './useSuggestions.ts'
import './suggest.css'

type Decision = 'accept' | 'reject'
const askOf = (decision: Decision, { id, record }: FactorySuggestion): DecideAsk => ({ suggestion: id, ...(decision === 'accept' && record && { seen: contentMark(record) }) })

type RowData = { suggestion: FactorySuggestion; title: string; key: string | null; count: number; stale: number }

const fits = ({ count, stale }: RowData) => stale < count

const NONE: FactorySuggestion[] = []
const plural = new Intl.PluralRules('en')
const counted = (n: number, one: string, other: string) => `${n} ${plural.select(n) === 'one' ? one : other}`

function noteOf(results: readonly DecideResult[]): string | null {
  const blocked = results.find(result => result.outcome === 'blocked' && result.message)
  if (blocked) return blocked.message
  const stale = results.filter(result => result.outcome === 'stale').length
  return stale ? `${counted(stale, 'change wasn’t', 'changes weren’t')} accepted, because you edited that text since.` : null
}

function acceptedWords(results: readonly DecideResult[]): string {
  const accepted = results.filter(result => result.outcome === 'accepted')
  const changes = accepted.filter(result => result.change).length
  const made = accepted.flatMap(({ change, record }) => (change || !record ? [] : [record.kind]))
  const [kind] = made
  const one = kind && made.every(other => other === kind) ? KINDS[kind] : null
  const created = made.length > 0 && `${counted(made.length, one?.name.toLowerCase() ?? 'record', one?.plural.toLowerCase() ?? 'records')} created`
  return [changes > 0 && `${counted(changes, 'change', 'changes')} accepted`, created].filter(Boolean).join(', ')
}

function useDecide() {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const held = useRef<{ ask: string; requestId: string } | null>(null)
  const press = async (decision: Decision, items: DecideAsk[]) => {
    if (busy) return
    const ask = JSON.stringify([decision, items])
    const requestId = held.current?.ask === ask ? held.current.requestId : newRequestId()
    held.current = { ask, requestId }
    setBusy(true)
    setNote(null)
    try {
      const results = await decide(decision, items, requestId)
      held.current = null
      setNote(noteOf(results))
      const done = results.filter(result => result.outcome === (decision === 'accept' ? 'accepted' : 'rejected')).length
      if (done) toast(decision === 'accept' ? acceptedWords(results) : `${counted(done, 'suggestion', 'suggestions')} rejected`, { action: 'Undo', onAction: () => void takeBack(results) })
    } catch (error) {
      if (isRefusal(error)) held.current = null
      setNote(refusalOf(error, 'Look at the suggestions before you try again.'))
    } finally {
      setBusy(false)
    }
  }
  const takeBack = async (results: readonly DecideResult[]) => {
    setNote(null)
    try {
      await undo(results)
    } catch (error) {
      toast(refusalOf(error), { tone: 'error' })
    }
  }
  return { busy, note, press }
}

export function SuggestionBox({ session }: { session: string }) {
  const all = useStore(s => s.factorySuggestions) ?? NONE
  const items = useMemo(() => all.filter(item => item.session === session && item.state === 'open').toSorted((a, b) => a.at.localeCompare(b.at)), [all, session])
  return <Suggested items={items} where="in this chat" />
}

export function FromAgents({ project, kind }: { project: string; kind: FactoryKind }) {
  const fresh = useNewSuggestions(project, kind)
  const items = useMemo(() => fresh.filter(item => item.from && !item.session), [fresh])
  const [name, ...others] = new Set(items.map(item => item.from?.agent.name))
  const by = name && !others.length ? `from ${name}` : 'from agents'
  return <Suggested items={items} where={by} by={by} isMixed={others.length > 0} />
}

function Suggested({ items, where, by, isMixed = false }: { items: readonly FactorySuggestion[]; where: string; by?: string; isMixed?: boolean }) {
  const requirements = useStore(s => s.requirements)
  const blueprints = useStore(s => s.blueprints)
  const workOrders = useStore(s => s.workOrders)
  const [folded, setFolded] = useState(false)
  const { busy, note, press } = useDecide()
  const rows = useMemo(() => {
    const records = { requirements, blueprints, workOrders, testCases: undefined }
    return items.map((suggestion): RowData => {
      const record = suggestion.of ? records[COLLECTION[suggestion.kind]]?.find(one => one.id === suggestion.of) : null
      const text = record && { title: record.title, body: record.body ?? [], criteria: 'criteria' in record ? record.criteria ?? [] : [] }
      return {
        suggestion, count: openCount(suggestion), key: record?.key ?? null,
        title: (record ? record.title : suggestion.record?.title)?.trim() || KINDS[suggestion.kind].name,
        stale: text ? openChanges(text, [suggestion]).filter(item => item.fit === 'stale').length : outdated(suggestion.record?.checks ?? [], id => requirements?.find(one => one.id === id)) ? 1 : 0,
      }
    })
  }, [items, requirements, blueprints, workOrders])
  const list = useRef<HTMLUListElement>(null)
  const decided = useRef<number | null>(null)
  useEffect(() => {
    const at = decided.current
    if (at === null || busy) return
    decided.current = null
    if (document.activeElement !== document.body) return
    const left = list.current?.querySelectorAll<HTMLElement>('.fac-sug-open') ?? []
    left[Math.min(at, left.length - 1)]?.focus()
  }, [busy, rows])
  const total = rows.reduce((n, row) => n + row.count, 0)
  if (!rows.length) return note && <p className="fac-sug-note" role="status">{note}</p>
  const away = awayFrom(rows[0]!.suggestion)
  const every = (decision: Decision) => press(decision, rows.map(row => askOf(decision, row.suggestion)))
  const scope = `all ${counted(total, 'suggestion', 'suggestions')} ${where}`
  return (
    <section className="fac-sug" aria-label={`Suggestions ${where}`}>
      <header className="fac-sug-head">
        <Button kind="ghost" size="sm" className="fac-sug-fold" aria-expanded={!folded} onClick={() => setFolded(now => !now)}>
          <Icon name="chevronDown" size={12} /><span className="fac-sug-total">{[counted(total, 'suggestion', 'suggestions'), by].filter(Boolean).join(' ')}</span>
        </Button>
        {away && <Button size="sm" to={away}>Open in the Factory</Button>}
        {!away && <Button kind="ghost" size="sm" disabled={busy} aria-label={`Reject ${scope}`} onClick={() => void every('reject')}>Reject all</Button>}
        {!away && rows.some(fits) && <Button size="sm" disabled={busy} aria-label={`Accept ${scope}`} onClick={() => void every('accept')}>Accept all</Button>}
      </header>
      {!folded && <ul ref={list} className="fac-sug-rows">{rows.map((row, i) => <Row key={row.suggestion.id} row={row} author={isMixed ? row.suggestion.from?.agent.name : undefined} busy={busy} press={(decision, items) => { decided.current = i; return press(decision, items) }} />)}</ul>}
      {note && <p className="fac-sug-note" role="status">{note}</p>}
    </section>
  )
}

function awayFrom({ kind, project }: FactorySuggestion): string | null {
  const list = listPath(kind, project)
  return otherAddress(list) ? list : null
}

function Row({ row, author, busy, press }: { row: RowData; author: string | undefined; busy: boolean; press: (decision: Decision, items: DecideAsk[]) => Promise<void> }) {
  const { suggestion, title, key, count, stale } = row
  const { kind } = suggestion
  const choose = (decision: Decision) => void press(decision, [askOf(decision, suggestion)])
  const what = `${key ? `${counted(count, 'change', 'changes')} to` : `new ${KINDS[kind].name.toLowerCase()}`} ${title}${author ? ` from ${author}` : ''}`
  const away = awayFrom(suggestion)
  const to = key ? recordPath(kind, key) : away
  const open = () => to ? navigate(to) : openDialog(close => <NewRecordDialog suggestion={suggestion} close={close} decide={decision => { close(); choose(decision) }} />)
  return (
    <li className="fac-sug-row">
      <Button kind="ghost" className="fac-sug-open press-row" onClick={open} title={title}>
        <Icon name={ICON[kind]} size={14} />
        <span className="fac-sug-title">{title}</span>
        {author && <span className="fac-sug-by"><span className="sr-only">from </span>{author}</span>}
        <span className="fac-sug-count">{stale === count ? <>Outdated{!key && <span className="sr-only"> {KINDS[kind].name.toLowerCase()}</span>}</> : !key ? <>New<span className="sr-only"> {KINDS[kind].name.toLowerCase()}</span></> : stale ? `${stale} of ${count} outdated` : <>{count}<span className="sr-only"> {plural.select(count) === 'one' ? 'change' : 'changes'}</span></>}</span>
      </Button>
      {!away && <span className="fac-sug-acts">
        <IconButton size="sm" icon="close" label={`Reject ${what}`} disabled={busy} onClick={() => choose('reject')} />
        {fits(row) && <IconButton size="sm" icon="check" label={`Accept ${what}`} disabled={busy} onClick={() => choose('accept')} />}
      </span>}
    </li>
  )
}
