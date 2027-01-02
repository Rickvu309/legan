import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { Button, Callout, Crumbs, EmptyState, Icon, Menu, Panel, SegmentedControl, usePopover, useToastClearance } from '../../../design-system/index.ts'
import { workingTime } from '../attempts/times.ts'
import { useRuns } from '../attempts/useAttempt.ts'
import { FACTORY_START } from '../frame/paths.ts'
import { hrefTo, navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { listPath, recordPath } from '../kit/kinds.ts'
import { RecordNotFound } from '../kit/RecordPage.tsx'
import type { Seek } from './changes/ChangesPane.tsx'
import { VisibleText } from './changes/parts.tsx'
import { Checks } from './Checks.tsx'
import { Criteria } from './Criteria.tsx'
import { Decision } from './Decision.tsx'
import { Files, ResolutionNotice, useVersions } from './Files.tsx'
import { Report } from './Report.tsx'
import { FollowUps } from './FollowUps.tsx'
import { Pictures } from './Pictures.tsx'
import { GithubGiven } from './Github.tsx'
import { History } from './History.tsx'
import { orderPath, reviewPath } from './paths.ts'
import { ChangedPaths, OldNames, ShowFile } from './Place.tsx'
import { oldNames, pathsOf } from './said.ts'
import { SpecChangeEditor } from './SpecChange.tsx'
import { useNextBuild } from './nextBuild.ts'
import { useAttempts, useReview, useReviewKeys, useReviews, useSpecs, type ReviewState } from './useReview.ts'
import { askedOnGithub, builtBy } from './words.ts'
import './review.css'

const NO_BREAK = '\u00a0'
const TWO_PANES = 900
const PHONE = 480
const ABOVE = 16

function Intro({ review }: { review: ReviewState }) {
  const { order, attempt, before, judging } = review
  const took = workingTime(attempt, useRuns(attempt))?.replace(' ', NO_BREAK)
  return (
    <header className="fac-rv-intro">
      <h1 className="type-section"><a href={hrefTo(orderPath(order.key))}>{attempt.title}</a></h1>
      <p className="fac-rv-by">{order.key}, attempt {attempt.n}. {builtBy(attempt.target.agent)} on {attempt.target.machineName}{took ? ` in ${took}` : ''}.</p>
      {before && judging && before.review.decision === 'changes_requested' && (
        <Callout tone="pending" size="sm" icon="reply" title={`You asked after attempt ${before.n}`}><p className="fac-rv-pre">{before.review.note || (before.review.githubCount ? 'See the GitHub items below.' : 'See the criteria you marked below.')}</p></Callout>
      )}
    </header>
  )
}

function BuiltFrom({ attempt }: { attempt: WorkAttempt }) {
  const { requirements, blueprints } = useSpecs()
  const { blueprint, requirements: pins } = attempt.pins
  const Spec = ({ kind, id, revision }: { kind: 'blueprint' | 'requirement'; id: string; revision: number }) => {
    const spec = (kind === 'blueprint' ? blueprints : requirements).find(item => item.id === id)
    return spec ? <a href={hrefTo(recordPath(kind, spec.key))} title={spec.title}>{spec.key} revision {revision}</a> : <>{kind === 'blueprint' ? 'Blueprint' : 'Requirement'} revision {revision}</>
  }
  const rows: [string, ReactNode][] = [
    ['Blueprint', <Spec key="blueprint" kind="blueprint" {...blueprint} />],
    ...pins.map((pin): [string, ReactNode] => ['Requirement', <Spec key={pin.id} kind="requirement" {...pin} />]),
    ['Repository', attempt.repository.replace(/^github\.com\//, '')],
    ...(attempt.evidence ? [['Branch', <VisibleText key="branch" text={attempt.evidence.branch} />], ['Based on', attempt.evidence.base.slice(0, 7)], ...(attempt.evidence.head ? [['Commit', attempt.evidence.head.slice(0, 7)] as [string, ReactNode]] : [])] as [string, ReactNode][] : []),
  ]
  return (
    <section className="fac-rv-built" aria-label="Built from">
      <h2 className="type-section">Built from</h2>
      <dl>{rows.map(([name, value], i) => <div key={i}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    </section>
  )
}

function AttemptMenu({ order, attempt, attempts }: { order: WorkOrder; attempt: WorkAttempt; attempts: readonly WorkAttempt[] }) {
  const menu = usePopover<HTMLButtonElement>()
  if (attempts.length < 2) return null
  return (
    <>
      <Button ref={menu.ref} kind="ghost" size="sm" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>Attempt {attempt.n} <Icon name="caretDown" /></Button>
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" width={200} label="Attempts" items={attempts.toReversed().map(item => ({ id: item.id, label: `Attempt ${item.n}`, checked: item.id === attempt.id, onSelect: () => navigate(reviewPath(order.key, item.n)) }))} />}
    </>
  )
}

function Review({ order, attempt, attempts, ask }: { order: WorkOrder; attempt: WorkAttempt; attempts: readonly WorkAttempt[]; ask: string | undefined }) {
  const leave = () => navigate(orderPath(order.key))
  const versions = useVersions(attempt.evidence)
  const review = useReview(order, attempt, attempts, leave, versions.complete, useNextBuild(order))
  const changesAsked = useRef(false)
  useEffect(() => {
    if (changesAsked.current || (ask !== 'changes' && ask !== 'github')) return
    if (review.reopen) {
      changesAsked.current = true
      review.reopen()
    } else if (review.judging) {
      changesAsked.current = true
      review.request()
    }
  })
  const githubAsked = useRef(false)
  useEffect(() => {
    if (githubAsked.current || ask !== 'github' || !review.changesOnly || review.draft.step !== 'changes' || review.github.old) return
    githubAsked.current = true
    review.github.read(true)
  })
  const githubNoted = useRef(false)
  useEffect(() => {
    const read = review.github.reading
    if (!githubAsked.current || githubNoted.current || !read?.ids.length) return
    githubNoted.current = true
    if (!review.draft.note.trim()) review.set({ note: askedOnGithub(read.feedback.comments.length, read.feedback.checks.length) })
  })
  useReviewKeys(review, leave)
  const reviews = useReviews(order.id)
  const project = useStore(s => s.projects.find(item => item.id === order.project))
  const body = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLElement>(null)
  const checks = useRef<HTMLElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  useToastClearance(bar)
  const { root, writing, setWriting, set, draft } = review
  const [width, setWidth] = useState(TWO_PANES)
  const narrow = width < TWO_PANES
  const phone = width < PHONE
  const pages = attempt.evidence?.pages
  const pictured = !!pages && 'shown' in pages
  const [side, setSide] = useState<'pages' | 'judge' | 'files'>(pictured ? 'pages' : 'judge')
  const [seek, setSeek] = useState<Seek | null>(null)
  const [asked, setAsked] = useState(0)
  const showFile = useCallback((path: string) => {
    setSide('files')
    setSeek({ path })
  }, [])
  const showChecks = () => {
    setSide('judge')
    setAsked(asked + 1)
  }
  useEffect(() => {
    const [section, column] = [checks.current, scroll.current]
    if (!asked || !section || !column) return
    section.focus({ preventScroll: true })
    column.scrollTop += section.getBoundingClientRect().top - column.getBoundingClientRect().top - ABOVE
  }, [asked])
  useLayoutEffect(() => {
    const el = body.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? TWO_PANES))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useEffect(() => root.current?.focus({ preventScroll: true }), [root])
  const changed = useMemo(() => pathsOf(attempt.evidence?.files ?? []), [attempt.evidence])
  const renamed = useMemo(() => oldNames(attempt.evidence?.files ?? []), [attempt.evidence])
  const evident = attempts.filter(item => item.evidence || item.id === order.latestAttempt)
  return (
    <ShowFile value={showFile}><OldNames value={renamed}><ChangedPaths value={changed}><Panel className="fac-review" bodyClassName="fac-rv-body" bodyRef={body} actions={<AttemptMenu order={order} attempt={attempt} attempts={evident} />}
      title={<Crumbs items={[
        ...(narrow ? [] : [{ label: project ? 'Work orders' : 'Factory', to: project ? listPath('workOrder', project.id) : FACTORY_START }]),
        { label: order.key, to: orderPath(order.key) },
        { label: <span className="iss-crumb-record">{phone ? 'Review' : `Review of attempt ${attempt.n}`}</span> },
      ]} />}>
      <div ref={root} tabIndex={-1} className="fac-rv-root" data-side={narrow ? side : undefined} data-writing={writing || undefined}>
        {narrow && !writing && <div className="fac-rv-switch"><SegmentedControl variant="inset" fill label="Show" value={side} onChange={picked => setSide(picked as typeof side)} options={[...(pictured ? [{ id: 'pages', label: 'Page' }] : []), { id: 'judge', label: phone || pictured ? 'Criteria' : 'Criteria and checks' }, { id: 'files', label: 'Files' }]} /></div>}
        <div className="fac-rv-left">
          <div ref={scroll} className="fac-rv-scroll">
            <Intro review={review} />
            <ResolutionNotice evidence={attempt.evidence} unavailable={versions.unavailable} show={showFile} />
            {attempt.github && <GithubGiven attempt={attempt} />}
            <FollowUps order={order} attempts={attempts} only={attempt.id} />
            <Criteria review={review} />
            <Report order={order} attempt={attempt} />
            <Checks attempt={attempt} section={checks} open={review.judging && !review.decided} />
            <BuiltFrom attempt={attempt} />
            <History title="Earlier reviews" order={order} attempts={attempts} reviews={reviews} shown={review.decided?.id ?? null} />
          </div>
          <section ref={bar} className="fac-rv-bar" aria-label="Decision"><Decision review={review} leave={leave} showChecks={showChecks} /></section>
        </div>
        <div className="fac-rv-right">
          {writing
            ? <SpecChangeEditor attempt={attempt} change={draft.change} onType={next => set(now => ({ change: next(now.change) }))} onClose={() => setWriting(false)} />
            : <>{pages && <Pictures pages={pages} head={attempt.evidence?.head ?? null} blueprint={attempt.pins.blueprint} />}<section className="fac-rv-files" aria-label="Changed files"><Files attempt={attempt} versions={versions} seek={seek} onShown={review.setChangesShown} /></section></>}
        </div>
      </div>
    </Panel></ChangedPaths></OldNames></ShowFile>
  )
}

export function ReviewPage({ params, query }: { params: Record<string, string>; query: Record<string, string> }) {
  const key = params['id'] ?? ''
  const order = useStore(s => s.workOrders?.find(item => item.key === key))
  const attempts = useAttempts(order?.id)
  if (!order) return <RecordNotFound kind="workOrder" id={key} />
  const attempt = query['attempt'] ? attempts.find(item => item.n === Number(query['attempt'])) : attempts.find(item => item.id === order.latestAttempt)
  if (!attempt) {
    return (
      <Panel title={<Crumbs items={[{ label: order.key, to: orderPath(order.key) }, { label: 'Review' }]} />}>
        <EmptyState variant="compact" title="Nothing to review yet" text={query['attempt'] ? `${order.key} has no attempt ${query['attempt']}.` : `${order.key} hasn’t been built yet.`}>
          <Button kind="primary" to={orderPath(order.key)}>Go to {order.key}</Button>
        </EmptyState>
      </Panel>
    )
  }
  return <Review key={attempt.id} order={order} attempt={attempt} attempts={attempts} ask={query['ask']} />
}
