import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { Block, CheckStatus, Criterion, CriterionVerdict, WorkAttemptContent as WorkAttempt, WorkCheck, WorkOrder, WorkReview } from '../../../../../shared/index.ts'
import {
  Button, Callout, CodeBlock, Collapse, Crumbs, DiffView, Field, Icon, IconButton, Input, Kbd, Menu, Panel, PropertyRow, SegmentedControl, Textarea, toast, useHotkey, usePerson, usePopover,
} from '../../../design-system/index.ts'
import { navigate, useRoute } from '../../../lib/router.ts'
import { Body, Criteria, StageMark, tabPath } from './kit.tsx'
import { day, edited, time, useWorld } from './state.tsx'
import { ORDER, PROJECT, REPO_NAME, diffsOf, type FileDiff, type World } from './world.ts'
import './review.css'

type Verdict = CriterionVerdict['verdict']

type SpecTarget = 'requirement' | 'blueprint'

type SpecContent = { title: string; body: Block[]; criteria: Criterion[] }

export type Draft = {
  verdicts: Record<string, Verdict>
  notes: Record<string, string>
  step: 'accept' | 'changes' | null
  reopened: boolean
  acceptNote: string
  note: string
  target: SpecTarget | null
  specs: Partial<Record<SpecTarget, SpecContent>>
  why: string
  lessonOpen: boolean
  lesson: string
}

type SentSpec = SpecContent & { target: SpecTarget; why: string; state: 'proposed' | 'accepted' | 'dismissed' | 'approved' | 'used' }

type Sent = { unproved: string[]; spec: SentSpec | null; lesson: { text: string; state: 'proposed' | 'kept' | 'dismissed' } | null }

export type Patch = 'normal' | 'large' | 'cut' | 'none'

const EMPTY: Draft = { verdicts: {}, notes: {}, step: null, reopened: false, acceptNote: '', note: '', target: null, specs: {}, why: '', lessonOpen: false, lesson: '' }

const SPEC = {
  requirement: { id: 'req-1', key: 'REQ-1' },
  blueprint: { id: 'bp-1', key: 'BP-1' },
}

const VERDICTS: { id: Verdict; label: string; icon: string }[] = [
  { id: 'met', label: 'Met', icon: 'check' },
  { id: 'unmet', label: 'Not met', icon: 'close' },
  { id: 'unclear', label: 'Unclear', icon: 'help' },
]

const CHECKS: Record<CheckStatus, { words: string; counted: string; icon: string; rank: number }> = {
  failed: { words: 'Failed', counted: 'failed', icon: 'xCircle', rank: 0 },
  timed_out: { words: 'Timed out', counted: 'timed out', icon: 'clock', rank: 1 },
  not_run: { words: 'Not run', counted: 'not run', icon: 'statusBacklog', rank: 2 },
  passed: { words: 'Passed', counted: 'passed', icon: 'check', rank: 3 },
}

const ranked = (checks: WorkCheck[]) => checks.toSorted((a, b) => CHECKS[a.status].rank - CHECKS[b.status].rank)
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const tally = (checks: WorkCheck[]) => (Object.keys(CHECKS) as CheckStatus[]).flatMap(status => {
  const n = checks.filter(c => c.status === status).length
  return n ? [{ status, words: `${n} ${CHECKS[status].counted}` }] : []
})
const problems = (checks: WorkCheck[]) => tally(checks).filter(t => t.status !== 'passed').map(t => t.words)

const AREAS = ['server/jobs', 'server/invoices', 'emails/templates/khach-hang/nhac-thanh-toan', 'app/src/pages/invoices', 'app/src/components', 'migrations']
const largeFiles = (): FileDiff[] => Array.from({ length: 60 }, (_, i) => ({
  path: `${AREAS[i % AREAS.length]}/${i === 8 ? 'thong_bao_hoa_don_sap_den_han_cho_khach_hang_doanh_nghiep_va_ca_nhan' : ['reminder', 'invoice', 'client', 'schedule', 'language'][i % 5]}-${i + 1}.ts`,
  hunks: [{ header: `@@ -${i + 1},4 +${i + 1},12 @@`, lines: [
    { type: 'context' as const, oldNum: i + 1, newNum: i + 1, text: "import { db } from '../db.ts'" },
    { type: 'remove' as const, oldNum: i + 2, text: 'export const reminders = []' },
    ...Array.from({ length: 6 + i % 9 }, (_x, l) => ({ type: 'add' as const, newNum: i + 2 + l, text: `  { day: ${l + 1}, subject: 'Hóa đơn ${i + 1}-${l + 1} sắp đến hạn' },` })),
  ] }],
}))

const cutFiles = (n: number): FileDiff[] => diffsOf(n).slice(0, 2).map((f, i) => i ? { ...f, hunks: f.hunks.map(h => ({ ...h, lines: h.lines.slice(0, 3) })) } : f)

const LIST = new Intl.ListFormat('en-GB', { type: 'conjunction' })
const numbered = (ns: number[], one: string, many: string) => ns.length === 1 ? `Criterion ${ns[0]} ${one}` : `Criteria ${LIST.format(ns.map(String))} ${many}`

const CHECK_SAYS: Record<CheckStatus, string> = { failed: 'failed', timed_out: 'timed out', not_run: 'wasn’t run', passed: 'passed' }

function notProved(attempt: WorkAttempt, verdicts: Record<string, Verdict>): string[] {
  const having = (v: Verdict | undefined) => attempt.criteria.flatMap((c, i) => verdicts[c.id] === v ? [i + 1] : [])
  const [unmet, unclear, open] = [having('unmet'), having('unclear'), having(undefined)]
  const evidence = attempt.evidence
  return [
    ...(unmet.length ? [numbered(unmet, 'isn’t met', 'aren’t met')] : []),
    ...(unclear.length ? [numbered(unclear, 'is unclear', 'are unclear')] : []),
    ...(open.length ? [numbered(open, 'isn’t judged', 'aren’t judged')] : []),
    ...(!evidence ? [`No evidence came back from ${attempt.target.machineName}`] : [
      ...ranked(evidence.checks).filter(c => c.status !== 'passed').map(c => `${c.name} ${CHECK_SAYS[c.status]}`),
      ...(evidence.checks.length ? [] : ['No checks ran']),
      ...(!evidence.patch ? ['There’s no diff to read'] : evidence.patchTruncated ? ['The diff was cut off'] : []),
    ]),
  ]
}

const pinned = (world: World, attempt: WorkAttempt, target: SpecTarget) => {
  const n = target === 'blueprint' ? attempt.pins.blueprint.revision : attempt.pins.requirements[0]!.revision
  return world.revisions.find(r => r.of === SPEC[target].id && r.n === n)!
}
const contentOf = (r: SpecContent): SpecContent => ({ title: r.title, body: r.body, criteria: r.criteria })
const plain = (r: SpecContent) => JSON.stringify([r.title.trim(), r.body.map(b => [b.type, 'text' in b ? b.text : '']), r.criteria.map(c => c.text)])

type Review = {
  order: WorkOrder
  attempt: WorkAttempt
  checks: WorkCheck[]
  diffs: FileDiff[]
  cut: boolean
  decided: WorkReview | undefined
  standing: WorkReview | undefined
  sent: Sent | undefined
  setSent: (change: Partial<Sent>) => void
  before: WorkReview | undefined
  past: WorkReview[]
  newer: number | null
  readOnly: boolean
  canReopen: boolean
  draft: Draft
  set: (change: Partial<Draft>) => void
  current: string | null
  setCurrent: (id: string | null) => void
  root: RefObject<HTMLDivElement | null>
  message: string
  errors: Partial<Record<'note' | 'why', string>>
  unproved: string[]
  next: 'judge' | 'accept' | 'changes'
  accept: () => void
  changes: () => void
  close: () => void
  confirm: () => void
}

type Kept = {
  drafts: Record<string, Draft>
  setDrafts: (fn: (d: Record<string, Draft>) => Record<string, Draft>) => void
  sent: Record<string, Sent>
  setSent: (fn: (d: Record<string, Sent>) => Record<string, Sent>) => void
  patch: Patch
}

const KeptContext = createContext<Kept | null>(null)
const ReviewContext = createContext<Review | null>(null)

const useReview = () => {
  const review = useContext(ReviewContext)
  if (!review) throw new Error('This part needs a ReviewPage')
  return review
}

function useReviewState(start: Partial<Draft> | undefined): Review | null {
  const { world, change } = useWorld()
  const { query } = useRoute()
  const { drafts, setDrafts, sent, setSent, patch } = useContext(KeptContext)!
  const root = useRef<HTMLDivElement>(null)
  const [current, setCurrent] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [errors, setErrors] = useState<Review['errors']>({})
  const finished = world.attempts.filter(a => a.state === 'done')
  const newest = finished.at(-1)
  const found = query['attempt'] ? finished.find(a => a.n === Number(query['attempt'])) : newest
  const attempt = useMemo(() => {
    if (!found?.evidence) return found
    if (patch === 'none') return { ...found, evidence: null }
    if (patch === 'large') return { ...found, evidence: { ...found.evidence, files: largeFiles().map((f, i) => ({ path: f.path, change: 'modified' as const, added: 6 + i % 9, removed: 1 })) } }
    return patch === 'cut' ? { ...found, evidence: { ...found.evidence, patchTruncated: true } } : found
  }, [found, patch])
  const diffs = useMemo(() => patch === 'large' ? largeFiles() : patch === 'cut' ? cutFiles(found?.n ?? 1) : diffsOf(found?.n ?? 1), [found, patch])
  const order = world.orders.find(o => o.id === ORDER)!
  if (!attempt || !newest) return null
  const draft = drafts[attempt.id] ?? { ...EMPTY, ...start }
  const checks = ranked(attempt.evidence?.checks ?? [])
  const standing = world.reviews.find(r => r.id === attempt.review)
  const decided = draft.reopened ? undefined : standing
  const newer = newest.n > attempt.n ? newest.n : null
  const canReopen = !newer && standing?.decision === 'accepted' && (order.stage === 'accepted' || order.stage === 'delivery_failed')
  const before = world.reviews.findLast(r => r.attempt === `att-${attempt.n - 1}`)
  const unproved = notProved(attempt, draft.verdicts)
  const set = (next: Partial<Draft>) => {
    setMessage('')
    setErrors({})
    setDrafts(d => ({ ...d, [attempt.id]: { ...(d[attempt.id] ?? draft), ...next } }))
  }
  const spec = (() => {
    if (!draft.target) return null
    const from = contentOf(pinned(world, attempt, draft.target))
    const now = draft.specs[draft.target] ?? from
    return plain(now) === plain(from) ? null : { ...now, target: draft.target }
  })()
  const unmet = attempt.criteria.some(c => draft.verdicts[c.id] === 'unmet')
  const decide = (decision: WorkReview['decision']) => {
    const accepted = decision === 'accepted'
    const lesson = draft.lessonOpen && !accepted ? draft.lesson.trim() : ''
    const review: WorkReview = {
      id: `rev-${attempt.n}-${world.reviews.length + 1}`, order: ORDER, attempt: attempt.id, n: attempt.n, decision, note: (accepted ? draft.acceptNote : draft.note).trim(),
      findings: accepted ? [] : [...(draft.note.trim() || unmet ? ['defect' as const] : []), ...(spec ? ['changed_understanding' as const] : []), ...(lesson ? ['lesson' as const] : [])],
      criteria: attempt.criteria.flatMap(c => draft.verdicts[c.id] ? [{ id: c.id, verdict: draft.verdicts[c.id]!, ...(draft.notes[c.id]?.trim() && { note: draft.notes[c.id]!.trim() }) }] : []),
      proposal: null, guidance: null, at: '2026-12-21T06:12:00.000Z', by: 'mv',
    }
    setSent(s => ({ ...s, [review.id]: { unproved: accepted ? unproved : [], spec: spec && !accepted ? { ...spec, why: draft.why.trim(), state: 'proposed' } : null, lesson: lesson ? { text: lesson, state: 'proposed' } : null } }))
    change(w => ({
      ...w, reviews: [...w.reviews, review], attempts: w.attempts.map(a => a.id === attempt.id ? { ...a, review: review.id } : a),
      orders: w.orders.map(o => o.id === ORDER ? { ...o, stage: decision, acceptedAttempt: accepted ? attempt.id : null } : o),
    }))
    set({ step: null, reopened: false })
    toast(accepted ? `Attempt ${attempt.n} accepted, not delivered yet` : `Changes requested on attempt ${attempt.n}`)
  }
  const accept = () => { if (unproved.length) set({ step: 'accept' }); else decide('accepted') }
  const changes = () => set({
    step: 'changes',
    ...(decided && { reopened: true, verdicts: Object.fromEntries(decided.criteria.map(c => [c.id, c.verdict])), notes: Object.fromEntries(decided.criteria.flatMap(c => c.note ? [[c.id, c.note]] : [])) }),
  })
  const send = () => {
    const wrong = {
      ...(!draft.note.trim() && !unmet && !spec && { note: 'Say what to fix, mark a criterion not met, or change the requirement or blueprint.' }),
      ...(spec && !draft.why.trim() && { why: 'Say why it changes.' }),
    }
    setErrors(wrong)
    const first = Object.keys(wrong)[0]
    if (first) requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-field="${first}"]`)?.focus())
    else decide('changes_requested')
  }
  const open = attempt.criteria.find(c => !draft.verdicts[c.id]) ?? attempt.criteria.find(c => draft.verdicts[c.id] !== 'met')
  const next = unmet ? 'changes' : open ? 'judge' : 'accept'
  return {
    order, attempt, checks, diffs, cut: !!attempt.evidence?.patchTruncated, decided, standing, before, newer, canReopen, draft, set, current, setCurrent, root, message, errors, unproved, next, accept, changes,
    readOnly: !!decided || !!newer,
    past: world.reviews.filter(r => r.id !== decided?.id && r.attempt !== before?.attempt && r.n <= attempt.n).toReversed(),
    sent: decided && sent[decided.id],
    setSent: part => decided && setSent(s => ({ ...s, [decided.id]: { ...s[decided.id]!, ...part } })),
    close: () => set({ step: null, reopened: false }),
    confirm: () => {
      if (draft.step === 'accept') decide('accepted')
      else if (draft.step === 'changes') send()
      else if (next === 'changes') changes()
      else if (next === 'accept') accept()
      else {
        const n = attempt.criteria.indexOf(open!) + 1
        setMessage(draft.verdicts[open!.id] ? `Criterion ${n} is unclear. Choose Request changes or Accept.` : `Criterion ${n} isn’t judged yet.`)
        requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-criterion="${open!.id}"]`)?.focus())
      }
    },
  }
}

function Keys() {
  const { attempt, draft, set, current, setCurrent, root, readOnly, confirm, close } = useReview()
  const ids = attempt.criteria.map(c => c.id)
  const go = (id: string) => {
    setCurrent(id)
    const row = root.current?.querySelector<HTMLElement>(`[data-criterion="${id}"]`)
    row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'nearest' })
  }
  const move = (by: number) => go(ids[current ? Math.min(ids.length - 1, Math.max(0, ids.indexOf(current) + by)) : 0]!)
  useHotkey('j', () => move(1), { within: root })
  useHotkey('k', () => move(-1), { within: root })
  useHotkey(['1', '2', '3', '4', '5'], e => {
    const verdict = VERDICTS[Number(e.key) - 1]
    if (!current) go(ids[0]!)
    else if (verdict) set({ verdicts: { ...draft.verdicts, [current]: verdict.id } })
  }, { within: root, enabled: !readOnly })
  useHotkey('mod+enter', confirm, { within: root, allowInInput: true, enabled: !readOnly })
  useHotkey('escape', () => draft.step ? close() : navigate('/work-order/WO-1'), { within: root })
  return null
}

export function ReviewPage({ children, bodyClassName, narrowAt, start }: { children: (inline: boolean) => ReactNode; bodyClassName: string; narrowAt: number; start?: Partial<Draft> | undefined }) {
  const review = useReviewState(start)
  const body = useRef<HTMLDivElement>(null)
  const [inline, setInline] = useState(false)
  useLayoutEffect(() => {
    const el = body.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setInline(e!.contentRect.width < narrowAt))
    ro.observe(el)
    return () => ro.disconnect()
  }, [narrowAt])
  const { world } = useWorld()
  const n = review?.attempt.n
  return (
    <Panel className="iss-page rv-page" bodyClassName={bodyClassName} bodyRef={body} data-inline={inline || undefined}
      title={<Crumbs items={[
        { label: <span className="iss-crumb-team"><Icon name="project" style={{ color: PROJECT.color }} /><span className="iss-crumb-team-name">{PROJECT.name}</span></span>, to: tabPath('work-orders') },
        { label: <span className="iss-crumb-record">WO-1</span>, to: '/work-order/WO-1' },
        { label: <span className="iss-crumb-record">Review</span> },
      ]} />}
      actions={world.attempts.length > 1 && (
        <SegmentedControl variant="inset" label="Attempt" className="rv-attempts" value={String(n)} options={world.attempts.map(a => ({ id: String(a.n), label: <><span className="rv-attempt-word">Attempt </span>{a.n}</> }))} onChange={id => navigate(`/work-order/WO-1/review?attempt=${id}`)} />
      )}>
      {review && (
        <ReviewContext.Provider value={review}>
          <Keys key={review.attempt.id} />
          <div ref={review.root} className="rv-root">{children(inline)}</div>
        </ReviewContext.Provider>
      )}
    </Panel>
  )
}

export function Intro({ compact }: { compact?: boolean }) {
  const { attempt, before, readOnly } = useReview()
  const minutes = attempt.endedAt ? Math.round((Date.parse(attempt.endedAt) - Date.parse(attempt.startedAt)) / 60_000) : null
  const unmet = before?.criteria.filter(c => c.verdict === 'unmet').map(c => attempt.criteria.findIndex(x => x.id === c.id) + 1) ?? []
  return (
    <header className="rv-intro">
      <h1 className={compact ? 'rv-title type-section' : 'rv-title type-title'}>{attempt.title}</h1>
      <p className="rv-by">WO-1, attempt {attempt.n}. Built by Claude Code on {attempt.target.machineName}{minutes ? ` in ${minutes} min` : ''}.</p>
      {before && !readOnly && (
        <Callout tone="pending" size="sm" icon="reply" title={before.decision === 'accepted' ? `You accepted attempt ${before.n}` : `You asked for changes on attempt ${before.n}`} className="rv-before">
          <p>{before.note}</p>
          {unmet.length > 0 && <p className="rv-before-unmet">Criterion {unmet.join(', ')} wasn’t met then.</p>}
        </Callout>
      )}
      <section aria-label="What the agent says it did" className="rv-summary">
        <h2 className="rv-label">What the agent says it did</h2>
        <p className="type-reading">{attempt.summary}</p>
      </section>
    </header>
  )
}

export function BuiltFrom() {
  const { attempt } = useReview()
  const { world } = useWorld()
  const { blueprint, requirements } = attempt.pins
  return (
    <section className="rv-built" aria-label="Built from">
      <h2 className="rv-label">Built from</h2>
      <div className="rv-built-rows">
        <PropertyRow icon="docRow" label="Blueprint" tip={world.blueprints.find(b => b.id === blueprint.id)?.title ?? ''} onClick={() => navigate('/blueprint/BP-1')}>BP-1 revision {blueprint.revision}</PropertyRow>
        {requirements.map(r => <PropertyRow key={r.id} icon="docRow" label="Requirement" tip={world.requirements.find(x => x.id === r.id)?.title ?? ''} onClick={() => navigate('/requirement/REQ-1')}>REQ-1 revision {r.revision}</PropertyRow>)}
        <PropertyRow icon="folder" label="Repository">{REPO_NAME}</PropertyRow>
        {attempt.evidence && <PropertyRow icon="railReviews" label="Branch">{attempt.evidence.branch}</PropertyRow>}
        {attempt.evidence && <PropertyRow icon="clock" label="Base commit">Based on {attempt.evidence.base.slice(0, 7)}</PropertyRow>}
      </div>
    </section>
  )
}

function CriterionRow({ criterion, n }: { criterion: Criterion; n: number }) {
  const { draft, set, current, setCurrent, readOnly, decided, before } = useReview()
  const [asked, setAsked] = useState(false)
  const row = useRef<HTMLLIElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const id = criterion.id
  const kept = decided?.criteria.find(c => c.id === id)
  const verdict = readOnly ? kept?.verdict : draft.verdicts[id]
  const note = draft.notes[id] ?? ''
  const then = before?.criteria.find(c => c.id === id && c.verdict !== 'met')
  const open = !readOnly && (asked || !!note || verdict === 'unmet' || verdict === 'unclear')
  const shown = VERDICTS.find(v => v.id === verdict)
  return (
    <li ref={row} tabIndex={-1} data-criterion={id} data-verdict={verdict} className={'rv-crit' + (current === id && !readOnly ? ' is-current' : '')} aria-label={`Criterion ${n}. ${criterion.text}`} onFocus={() => setCurrent(id)}
      onKeyDown={e => { if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && e.target === row.current && !readOnly) { e.preventDefault(); setAsked(true); requestAnimationFrame(() => field.current?.focus()) } }}>
      <span className="rv-crit-n" aria-hidden="true">{n}</span>
      <div className="rv-crit-main">
        <p className="rv-crit-text">{criterion.text}</p>
        {then && !readOnly && <p className="rv-then"><Icon name="reply" /><span><b>Not met in attempt {before!.n}.</b> {then.note}</span></p>}
      </div>
      <div className="rv-crit-set">
        {readOnly ? <span className="rv-verdict" data-verdict={verdict}>{shown && <Icon name={shown.icon} />}{shown?.label ?? 'Not judged'}</span>
          : <SegmentedControl variant="inset" label={`Verdict on criterion ${n}`} value={verdict as string} options={VERDICTS} onChange={v => set({ verdicts: { ...draft.verdicts, [id]: v as Verdict } })} />}
        {!readOnly && !open && <IconButton icon="pencil" size="sm" className="rv-add-note" label={`Add a note on criterion ${n}`} onClick={() => { setAsked(true); requestAnimationFrame(() => field.current?.focus()) }} />}
      </div>
      {open && <Textarea ref={field} bordered autoSize rows={1} className="rv-crit-note" aria-label={`Note on criterion ${n}`} value={note}
        placeholder={verdict === 'unmet' ? 'What did you see instead?' : verdict === 'unclear' ? 'What would you need to see?' : 'Add a note'}
        onChange={e => set({ notes: { ...draft.notes, [id]: e.target.value } })} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); row.current?.focus() } }} />}
      {readOnly && kept?.note && <p className="rv-crit-kept">{kept.note}</p>}
    </li>
  )
}

export function CriteriaReview() {
  const { attempt, readOnly } = useReview()
  return (
    <section className="rv-criteria" aria-label="Acceptance criteria">
      <div className="rv-head">
        <h2 className="type-section">Acceptance criteria</h2>
        {!readOnly && <p className="rv-keys"><Kbd>J</Kbd><Kbd>K</Kbd> move <Kbd>1</Kbd> met <Kbd>2</Kbd> not met <Kbd>3</Kbd> unclear</p>}
      </div>
      <ol>{attempt.criteria.map((c, i) => <CriterionRow key={c.id} criterion={c} n={i + 1} />)}</ol>
    </section>
  )
}

const seconds = (ms: number | null) => ms == null ? '' : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`
const result = (c: WorkCheck) => c.status === 'failed' && c.exitCode != null ? `Failed, exit code ${c.exitCode}` : CHECKS[c.status].words

function CheckLog({ check }: { check: WorkCheck }) {
  return check.log ? <CodeBlock code={check.log} className="rv-log" />
    : <p className="rv-nolog">{check.status === 'not_run' ? 'This check didn’t run, so it says nothing about this attempt.' : 'The computer kept no log for this check.'}</p>
}

export const CheckTally = ({ checks }: { checks: WorkCheck[] }) => (
  <span className="rv-tally">{tally(checks).map(t => <span key={t.status} data-check={t.status}>{t.words}</span>)}</span>
)

function CheckFace({ check }: { check: WorkCheck }) {
  return <>
    <Icon name={CHECKS[check.status].icon} className="rv-check-mark" />
    <span className="rv-check-name">{check.name}</span>
  </>
}

const NoChecks = () => <Callout tone="pending" size="sm" title="No checks ran"><p>Nothing but the agent’s word says this works. Read the change before you accept it.</p></Callout>

function CheckRow({ check }: { check: WorkCheck }) {
  const [open, setOpen] = useState(false)
  return (
    <li className="rv-check" data-check={check.status}>
      {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
      <button type="button" className="rv-check-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <CheckFace check={check} />
        <code>{check.command}</code>
        <span className="rv-check-result">{result(check)}</span>
        <span className="rv-check-time">{seconds(check.durationMs)}</span>
        <Icon name="caretDown" className={'chev' + (open ? '' : ' shut')} />
      </button>
      <Collapse open={open}><div className="rv-check-log"><CheckLog check={check} /></div></Collapse>
    </li>
  )
}

export function Checks({ which }: { which: 'open' | 'passed' }) {
  const { checks } = useReview()
  const [shown, setShown] = useState(false)
  const open = checks.filter(c => c.status !== 'passed')
  const passed = checks.filter(c => c.status === 'passed')
  if (which === 'open') return !checks.length ? <section className="rv-checks" aria-label="Checks"><NoChecks /></section> : open.length > 0 && (
    <section className="rv-checks" aria-label="Checks that didn’t pass">
      <div className="rv-head"><h2 className="type-section">Checks that didn’t pass</h2></div>
      <ul>{open.map(c => <CheckRow key={c.name} check={c} />)}</ul>
    </section>
  )
  return passed.length > 0 && (
    <section className="rv-checks" aria-label="Checks that passed">
      <Button size="sm" kind="ghost" aria-expanded={shown} onClick={() => setShown(v => !v)}>{passed.length} {passed.length === 1 ? 'check' : 'checks'} passed</Button>
      {shown && <ul>{passed.map(c => <CheckRow key={c.name} check={c} />)}</ul>}
    </section>
  )
}

const MANY = 12
const fileId = (path: string) => 'rv-file-' + path.replace(/[^\w]+/g, '-')

type FilesStore = { paths: string[]; at: string | null; go: (path: string) => void; opened: Record<string, number>; all: { open: boolean; n: number }; setAll: (open: boolean) => void }
const FilesContext = createContext<FilesStore | null>(null)
const useFiles = () => useContext(FilesContext)!

export function Files({ children }: { children: ReactNode }) {
  const { attempt } = useReview()
  const paths = (attempt.evidence?.files ?? []).map(f => f.path)
  const [at, setAt] = useState<string | null>(null)
  const [opened, setOpened] = useState<Record<string, number>>({})
  const [all, setAllState] = useState({ open: paths.length <= MANY, n: 0 })
  const go = (path: string) => {
    setAt(path)
    if (!all.open) setOpened(o => ({ ...o, [path]: (o[path] ?? 0) + 1 }))
    requestAnimationFrame(() => document.getElementById(fileId(path))?.scrollIntoView({ block: 'start' }))
  }
  const setAll = (open: boolean) => { setOpened({}); setAllState({ open, n: all.n + 1 }) }
  return <FilesContext.Provider value={{ paths, at, go, opened, all, setAll }}>{children}</FilesContext.Provider>
}

export function FilesHead({ jump }: { jump?: boolean }) {
  const { attempt } = useReview()
  const { paths, go, all, setAll } = useFiles()
  const menu = usePopover<HTMLButtonElement>()
  const files = attempt.evidence?.files ?? []
  const sum = (key: 'added' | 'removed') => files.reduce((n, f) => n + (f[key] ?? 0), 0)
  return (
    <div className="rv-head rv-files-head">
      <h2 className="type-section">{attempt.evidence ? `${plural(files.length, 'file', 'files')} changed` : 'Changed files'}</h2>
      {attempt.evidence && <span className="rv-counts"><span className="is-plus">+{sum('added')}</span> <span className="is-minus">-{sum('removed')}</span></span>}
      <span className="spacer" />
      {files.length > MANY && <Button kind="ghost" size="sm" onClick={() => setAll(!all.open)}>{all.open ? 'Collapse all' : 'Expand all'}</Button>}
      {jump && files.length > 0 && <Button ref={menu.ref as never} size="sm" icon="search" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>Go to file</Button>}
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" search placeholder="Find a file…" width={400} label="Changed files" items={paths.map(p => ({ id: p, label: p, onSelect: () => go(p) }))} />}
    </div>
  )
}

export function Diffs() {
  const { attempt, diffs, cut } = useReview()
  const { opened, all } = useFiles()
  if (!attempt.evidence) return (
    <Callout tone="error" size="sm" title="There’s no diff to read">
      <p>{attempt.target.machineName} sent no evidence for this attempt. Look at the change on that computer before you accept it.</p>
    </Callout>
  )
  const files = attempt.evidence.files
  const missing = files.filter(f => !diffs.some(d => d.path === f.path)).length
  return (
    <div className="rv-diffs">
      {cut && (
        <Callout tone="error" size="sm" title="The diff was cut off">
          <p>It was too large to send. {plural(missing, 'file isn’t', 'files aren’t')} shown here, and the last one shown may stop early. The whole change is on {attempt.target.machineName}, on branch {attempt.evidence.branch}.</p>
        </Callout>
      )}
      {files.map(f => {
        const diff = diffs.find(d => d.path === f.path)
        return (
          <div key={f.path} id={fileId(f.path)} className="rv-file">
            <DiffView key={`${all.n}-${opened[f.path] ?? 0}`} filename={f.path} status={f.change === 'renamed' ? 'modified' : f.change} additions={f.added ?? 0} deletions={f.removed ?? 0}
              defaultOpen={all.open || !!opened[f.path]} hunks={diff?.hunks ?? [{ header: 'Not shown. The diff was cut off before this file.' }]} />
          </div>
        )
      })}
    </div>
  )
}

function SpecEditor() {
  const { attempt, draft, set, errors } = useReview()
  const { world } = useWorld()
  const target = draft.target!
  const from = pinned(world, attempt, target)
  const value = draft.specs[target] ?? contentOf(from)
  const latest = useRef(value)
  latest.current = value
  const edit = (next: Partial<SpecContent>) => {
    latest.current = { ...latest.current, ...next }
    set({ specs: { ...draft.specs, [target]: latest.current } })
  }
  return (
    <section className="rv-extra" aria-label="Change the requirement or blueprint">
      <div className="rv-extra-head">
        <SegmentedControl variant="inset" label="What to change" value={target} onChange={t => set({ target: t as SpecTarget })} options={[{ id: 'requirement', label: SPEC.requirement.key }, { id: 'blueprint', label: SPEC.blueprint.key }]} />
        <IconButton icon="close" size="sm" label="Leave the change out" onClick={() => set({ target: null })} />
      </div>
      <p className="rv-extra-hint">Edit a copy of {SPEC[target].key} revision {from.n}. Nothing changes until you accept it.</p>
      <div className="rv-spec" key={target}>
        <Input aria-label="Title" value={value.title} onChange={e => edit({ title: e.target.value })} />
        <div className="rv-spec-body"><Body id={`${target}-${attempt.id}`} value={value.body} placeholder="What should change?" onChange={body => edit({ body })} /></div>
        {target === 'requirement' && <Criteria value={value.criteria} onChange={criteria => edit({ criteria })} />}
      </div>
      <Field label="Why does it change?" error={errors.why}>
        <Textarea bordered autoSize rows={1} data-field="why" value={draft.why} onChange={e => set({ why: e.target.value })} />
      </Field>
    </section>
  )
}

function RequestChanges() {
  const { attempt, draft, set, errors, close, confirm, standing } = useReview()
  const marked = attempt.criteria.flatMap((c, i) => {
    const verdict = draft.verdicts[c.id]
    return verdict && verdict !== 'met' ? [`Criterion ${i + 1} is ${verdict === 'unmet' ? 'not met' : 'unclear'}.${draft.notes[c.id] ? ` ${draft.notes[c.id]}` : ''}`] : []
  })
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => field.current?.focus({ preventScroll: true }), [])
  return (
    <form className="rv-step" aria-label="Request changes" onSubmit={e => { e.preventDefault(); confirm() }} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close() } }}>
      <div className="rv-step-fields">
        <div>
          <h2 className="type-section">Request changes</h2>
          {standing && <p className="rv-extra-hint">Attempt {attempt.n} stops being accepted when you send this.</p>}
        </div>
        <Field label="What should be fixed?" error={errors.note} description={marked.length ? `Sent with it: ${marked.join(' ')}` : 'The agent reads this first on the next attempt.'}>
          <Textarea ref={field} bordered autoSize rows={2} data-field="note" value={draft.note} onChange={e => set({ note: e.target.value })} />
        </Field>
        {draft.target && <SpecEditor />}
        {draft.lessonOpen && (
          <section className="rv-extra" aria-label="Keep a lesson">
            <div className="rv-extra-row">
              <Field label="Lesson for later work orders" description="One or two sentences. You decide after sending whether to keep it.">
                <Textarea bordered autoSize rows={1} value={draft.lesson} onChange={e => set({ lesson: e.target.value })} />
              </Field>
              <IconButton icon="close" size="sm" label="Leave the lesson out" onClick={() => set({ lessonOpen: false })} />
            </div>
          </section>
        )}
        {(!draft.target || !draft.lessonOpen) && (
          <div className="rv-extras">
            {!draft.target && <Button size="sm" icon="plus" onClick={() => set({ target: 'requirement' })}>Change the requirement or blueprint</Button>}
            {!draft.lessonOpen && <Button size="sm" icon="plus" onClick={() => set({ lessonOpen: true })}>Keep a lesson</Button>}
          </div>
        )}
      </div>
      <div className="rv-step-foot"><Button onClick={close}>Back</Button><Button type="submit" kind="primary" kbd="⌘ ↵">Request changes</Button></div>
    </form>
  )
}

function Unproved({ items }: { items: string[] }) {
  return <ul className="rv-unproved">{items.map(c => <li key={c}><Icon name="alert" />{c}</li>)}</ul>
}

function AcceptStep() {
  const { attempt, draft, set, unproved, close, confirm } = useReview()
  const button = useRef<HTMLElement>(null)
  useEffect(() => button.current?.focus({ preventScroll: true }), [])
  return (
    <form className="rv-step" aria-label={`Accept attempt ${attempt.n}`} onSubmit={e => { e.preventDefault(); confirm() }} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close() } }}>
      <div className="rv-step-fields">
        <div><h2 className="type-section">Accept anyway?</h2><p className="rv-extra-hint">These aren’t proved. The list is kept with your review.</p></div>
        <Unproved items={unproved} />
        <Field label="Reason (optional)">
          <Textarea bordered autoSize rows={1} value={draft.acceptNote} onChange={e => set({ acceptNote: e.target.value })} />
        </Field>
      </div>
      <div className="rv-step-foot"><Button onClick={close}>Back</Button><Button ref={button} type="submit" kind="primary" kbd="⌘ ↵">Accept anyway</Button></div>
    </form>
  )
}

function SentChange({ spec }: { spec: SentSpec }) {
  const { setSent } = useReview()
  const { world, change } = useWorld()
  const { id, key } = SPEC[spec.target]
  const blueprint = world.blueprints.find(b => b.id === 'bp-1')!
  const requirement = world.requirements.find(r => r.id === 'req-1')!
  const step = (state: SentSpec['state']) => setSent({ spec: { ...spec, state } })
  const accept = () => {
    const fields = { title: spec.title, body: spec.body, revisionMark: 'changed' }
    change(w => spec.target === 'requirement' ? { ...w, requirements: w.requirements.map(r => r.id === id ? { ...r, ...fields, criteria: spec.criteria } : r) }
      : { ...w, blueprints: w.blueprints.map(b => b.id === id ? { ...b, ...fields } : b) })
    step('accepted')
  }
  const next = (blueprint.revision ?? 0) + 1
  const requirementNext = (requirement.revision ?? 0) + (edited(requirement) ? 1 : 0)
  const approve = () => {
    const at = '2026-12-21T06:14:00.000Z'
    const row = { project: PROJECT.id, at, by: 'mv', mark: 'kept', cause: 'approved' as const, requirements: [] }
    change(w => ({
      ...w,
      blueprints: w.blueprints.map(b => b.id === 'bp-1' ? { ...b, revision: next, revisionMark: 'kept', approved: { revision: next, at, by: 'mv', requirements: [{ id: 'req-1', revision: requirementNext }] } } : b),
      requirements: w.requirements.map(r => r.id === 'req-1' ? { ...r, revision: requirementNext, revisionMark: 'kept' } : r),
      revisions: [...w.revisions, { ...row, id: `bp-1-r${next}`, kind: 'blueprint', of: 'bp-1', key: 'BP-1', n: next, title: blueprint.title, body: blueprint.body, criteria: [] },
        ...(requirementNext > (requirement.revision ?? 0) ? [{ ...row, id: `req-1-r${requirementNext}`, kind: 'requirement' as const, of: 'req-1', key: 'REQ-1', n: requirementNext, title: requirement.title, body: requirement.body, criteria: requirement.criteria }] : [])],
    }))
    step('approved')
  }
  const use = () => {
    change(w => ({ ...w, orders: w.orders.map(o => o.id === ORDER ? { ...o, pins: { blueprint: { id: 'bp-1', revision: blueprint.revision! }, requirements: [{ id: 'req-1', revision: requirement.revision! }], at: '2026-12-21T06:15:00.000Z' } } : o) }))
    step('used')
  }
  const says = {
    proposed: `Your change to ${key} is waiting.`,
    dismissed: `The change to ${key} was dismissed.`,
    accepted: `${key} is changed. Work orders keep using the approved revisions until you approve BP-1 again.`,
    approved: `BP-1 revision ${blueprint.revision} is approved. WO-1 still uses the older revisions.`,
    used: `WO-1 uses BP-1 revision ${blueprint.revision} and REQ-1 revision ${requirement.revision} from the next attempt.`,
  }[spec.state]
  return (
    <div className="rv-follow">
      <p><b>{says}</b>{(spec.state === 'proposed' || spec.state === 'dismissed') && ` ${spec.why}`}</p>
      <div className="rv-follow-do">
        {spec.state === 'proposed' && <><Button size="sm" onClick={accept}>Accept change</Button><Button size="sm" kind="ghost" onClick={() => step('dismissed')}>Dismiss</Button></>}
        {spec.state === 'accepted' && <Button size="sm" onClick={approve}>Approve BP-1 (revision {next})</Button>}
        {spec.state === 'approved' && <Button size="sm" onClick={use}>Use it in WO-1</Button>}
      </div>
    </div>
  )
}

function SentLesson({ lesson }: { lesson: NonNullable<Sent['lesson']> }) {
  const { setSent } = useReview()
  const says = { proposed: 'Keep this lesson for later work orders?', kept: 'Lesson kept for later work orders.', dismissed: 'Lesson dismissed.' }[lesson.state]
  return (
    <div className="rv-follow">
      <p><b>{says}</b> {lesson.text}</p>
      {lesson.state === 'proposed' && <div className="rv-follow-do"><Button size="sm" onClick={() => setSent({ lesson: { ...lesson, state: 'kept' } })}>Keep</Button><Button size="sm" kind="ghost" onClick={() => setSent({ lesson: { ...lesson, state: 'dismissed' } })}>Dismiss</Button></div>}
    </div>
  )
}

function Decided({ review }: { review: WorkReview }) {
  const { attempt, sent, canReopen, changes, newer } = useReview()
  const who = usePerson(review.by)?.name ?? 'You'
  const accepted = review.decision === 'accepted'
  const open = sent?.unproved ?? notProved(attempt, Object.fromEntries(review.criteria.map(c => [c.id, c.verdict])))
  return (
    <div className="rv-decided" data-decision={review.decision}>
      <div className="rv-decided-words">
        <p className="rv-decided-head"><StageMark stage={review.decision} /><b>{accepted ? 'Accepted, not delivered' : 'Changes requested'}</b></p>
        <p className="rv-decided-by">{who}, {day(review.at)} at {time(review.at)}</p>
        {review.note && <p className="rv-decided-note">{review.note}</p>}
        {accepted && open.length > 0 && <div className="rv-decided-open"><p>Not proved</p><Unproved items={open} /></div>}
        {sent?.spec && <SentChange spec={sent.spec} />}
        {sent?.lesson && <SentLesson lesson={sent.lesson} />}
      </div>
      <div className="rv-decide-actions">
        {canReopen && <Button onClick={changes}>Request changes</Button>}
        <Button kind={accepted && !newer ? 'primary' : 'secondary'} to="/work-order/WO-1">{accepted && !newer ? 'Go to WO-1 to deliver' : 'Go to WO-1'}</Button>
      </div>
    </div>
  )
}

export function Decision() {
  const { attempt, draft, decided, newer, checks, cut, message, next, accept, changes } = useReview()
  if (decided) return <Decided review={decided} />
  if (newer) return <p className="rv-decided-by">Attempt {newer} is newer, so attempt {attempt.n} can’t be reviewed. <Button size="sm" to={`/work-order/WO-1/review?attempt=${newer}`}>Review attempt {newer}</Button></p>
  if (draft.step === 'changes') return <RequestChanges />
  if (draft.step === 'accept') return <AcceptStep />
  const total = attempt.criteria.length
  const count = (v: Verdict | undefined) => attempt.criteria.filter(c => draft.verdicts[c.id] === v).length
  const words = count('met') === total ? `All ${total} criteria met` : [
    ...(count('unmet') ? [`${count('unmet')} not met`] : []), ...(count('unclear') ? [`${count('unclear')} unclear`] : []), ...(count('met') ? [`${count('met')} met`] : []), ...(count(undefined) ? [`${count(undefined)} not judged`] : []),
  ].join(', ')
  const bad = checks.filter(c => c.status !== 'passed')
  const open = !attempt.evidence ? 'No evidence came back' : [!checks.length ? 'No checks ran' : bad.length > 2 ? `Checks: ${problems(checks).join(', ')}` : bad.map(c => `${c.name} ${CHECK_SAYS[c.status]}`).join('. '), cut ? 'Diff cut off' : ''].filter(Boolean).join('. ')
  return (
    <div className="rv-decide" data-next={next}>
      <div className="rv-decide-words">
        <p className="rv-decide-state">{count('met') === total ? words : `Criteria: ${words}`}</p>
        {open && <p className="rv-decide-open"><Icon name="alert" />{open}</p>}
        <p className="rv-decide-message" role="alert">{message}</p>
      </div>
      <div className="rv-decide-actions">
        <Button kind={next === 'changes' ? 'primary' : 'secondary'} onClick={changes} {...(next === 'changes' && { kbd: '⌘ ↵' })}>Request changes</Button>
        <Button kind={next === 'accept' ? 'primary' : 'secondary'} onClick={accept} {...(next === 'accept' && { kbd: '⌘ ↵' })}>Accept</Button>
      </div>
    </div>
  )
}

export function History() {
  const { past } = useReview()
  if (!past.length) return null
  return (
    <section className="rv-history" aria-label="Earlier reviews">
      <h2 className="type-section">Earlier reviews</h2>
      <ul>{past.map(r => (
        <li key={r.id}><StageMark stage={r.decision} /><p><b>Attempt {r.n}, {r.decision === 'accepted' ? 'accepted' : 'changes requested'}</b> <span>{day(r.at)}</span>{r.note && <><br />{r.note}</>}</p></li>
      ))}</ul>
    </section>
  )
}

export function ReviewProvider({ patch = 'normal', children }: { patch?: Patch | undefined; children: ReactNode }) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [sent, setSent] = useState<Record<string, Sent>>({})
  const kept = useMemo(() => ({ drafts, setDrafts, sent, setSent, patch }), [drafts, sent, patch])
  return <KeptContext.Provider value={kept}>{children}</KeptContext.Provider>
}

export function AttemptReview({ start }: { start?: Partial<Draft> | undefined }) {
  const [side, setSide] = useState('review')
  return (
    <ReviewPage bodyClassName="rv-b" narrowAt={860} start={start}>
      {inline => (
        <Files>
          {inline && <div className="rv-switch"><SegmentedControl variant="inset" fill label="Show" value={side} onChange={setSide} options={[{ id: 'review', label: 'Criteria and checks' }, { id: 'files', label: 'Files' }]} /></div>}
          <div className="rv-panes" data-side={inline ? side : undefined}>
            <div className="rv-left">
              <div className="rv-left-scroll"><Intro compact /><Checks which="open" /><CriteriaReview /><Checks which="passed" /><BuiltFrom /><History /></div>
              <section className="rv-left-decision" aria-label="Decision"><Decision /></section>
            </div>
            <section className="rv-right" aria-label="Changed files"><FilesHead jump /><Diffs /></section>
          </div>
        </Files>
      )}
    </ReviewPage>
  )
}
