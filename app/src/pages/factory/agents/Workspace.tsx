import { useMemo, useRef, useState } from 'react'
import { Button, EmptyState, Icon, Tabs } from '../../../design-system/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { useBuild } from '../attempts/useBuild.tsx'
import { CheckList } from '../attempts/Evidence.tsx'
import { filesOf, untested } from '../attempts/checks.ts'
import type { HomeFacts } from '../home/home.ts'
import { recordPath } from '../kit/kinds.ts'
import { StageMark, stageOf } from '../kit/marks.tsx'
import { specState } from '../kit/spec.ts'
import { buildAnyway } from '../work-orders/OrderBlocked.tsx'
import { useOrderRows } from '../work-orders/rows.ts'
import { reviewPath } from '../review/paths.ts'
import { builtIn, pullsIn, type Built, type Pull, type Shown } from './workspace.ts'

const TABS: { id: Shown; label: string }[] = [{ id: 'review', label: 'Review' }, { id: 'files', label: 'Files' }, { id: 'pulls', label: 'Pull requests' }, { id: 'requirements', label: 'Requirements' }]

const FIRST = 20

const PULL_WORDS = { open: 'Open', merged: 'Merged', closed: 'Closed' }

export const isShown = (tab: string | undefined): tab is Shown => TABS.some(one => one.id === tab)

type WorkspaceProps = { facts: HomeFacts; following: string | null; tab: Shown; onTab: (tab: Shown) => void }

export function Workspace({ facts, following, tab, onTab }: WorkspaceProps) {
  const built = useMemo(() => builtIn(facts), [facts])
  const pulls = useMemo(() => pullsIn(facts), [facts])
  const [picked, setPicked] = useState<string | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const chosen = built.find(one => one.order.id === picked) ?? (following ? built.find(one => one.order.id === following) : built[0])
  const pick = (id: string) => {
    setPicked(id)
    panel.current?.scrollTo({ top: 0 })
    requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true }))
  }
  return (
    <section className="fac-work" aria-label="Workspace">
      <Tabs tabs={TABS} value={tab} onChange={id => onTab(id as Shown)} variant="line" label="Workspace" panelId="fac-work" />
      <div ref={panel} id="fac-work" role="tabpanel" aria-labelledby={`fac-work-${tab}`} tabIndex={0} className="fac-work-body">
        {tab === 'requirements' ? <Requirements facts={facts} /> : tab === 'pulls' ? <Pulls pulls={pulls} /> : (
          <>
            {chosen ? tab === 'files' ? <Files built={chosen} /> : <Review built={chosen} attempts={facts.attempts} />
              : <EmptyState variant={following || built.length ? 'inline' : 'compact'} title={following ? 'Nothing to review yet' : 'No builds yet'} text={following ? 'The checks and the changed files show here when the build finishes.' : 'When an agent finishes a build, its checks and its changed files show here.'} />}
            <Others built={built.filter(one => one !== chosen)} onPick={pick} />
          </>
        )}
      </div>
    </section>
  )
}

function Head({ built: { order, attempt } }: { built: Built }) {
  return (
    <header className="fac-work-head">
      <h2 tabIndex={-1}>{order.title}</h2>
      <p><StageMark stage={order.stage} latestAttempt={attempt.state} /><span>{stageOf(order.stage).words}</span><a href={hrefTo(`${recordPath('workOrder', order.key)}?attempt=${attempt.n}`)}>{order.key}, attempt {attempt.n}</a></p>
    </header>
  )
}

const NOTHING_TO_SAVE = () => Promise.resolve()

const BUILDS: ReadonlySet<Built['order']['stage']> = new Set(['ready', 'failed', 'changes_requested'])

function BuildNext({ order, attempts }: { order: Built['order']; attempts: HomeFacts['attempts'] }) {
  const waitsFor = useOrderRows(order.project).find(one => one.id === order.id)?.waitsFor ?? []
  const step = useBuild(order, attempts, NOTHING_TO_SAVE, buildAnyway({ key: order.key, waitsFor }), false)
  return step && <section className="fac-work-next" aria-label="Next step"><div className="fac-work-acts">{step.primary}</div><div className="fac-work-note">{step.note}</div></section>
}

function Review({ built, attempts }: { built: Built; attempts: HomeFacts['attempts'] }) {
  const { order, attempt } = built
  const waits = order.stage === 'review' && order.latestAttempt === attempt.id
  const nothing = untested(attempt)
  return (
    <>
      <Head built={built} />
      {BUILDS.has(order.stage) && <BuildNext key={order.id} order={order} attempts={attempts.filter(one => one.order === order.id)} />}
      {attempt.summary && <p className="fac-work-said">{attempt.summary}</p>}
      <section className="fac-at" aria-label="Checks">
        <h3>Checks</h3>
        <CheckList attempt={attempt} />
        {nothing && <p className="fac-at-quiet">{nothing}</p>}
      </section>
      <Button kind={waits ? 'primary' : 'secondary'} to={reviewPath(order.key, attempt.n)}>{waits ? `Review attempt ${attempt.n}` : 'Open the review'}</Button>
    </>
  )
}

const signed = (sign: string, lines: number | null): string => lines === null ? '' : `${sign}${lines.toLocaleString('en-US')}`

function Files({ built }: { built: Built }) {
  const { order, attempt } = built
  const files = attempt.evidence?.files ?? []
  const to = hrefTo(reviewPath(order.key, attempt.n))
  return (
    <>
      <Head built={built} />
      {files.length ? (
        <section aria-label="Changed files">
          <h3>{attempt.evidence && filesOf(attempt.evidence)?.words}</h3>
          <ul className="fac-work-rows">
            {files.map(({ path, change, added, removed }) => (
              <li key={path}>
                <a href={to}>
                  <Icon name="file" /><span className="fac-work-path">{path}</span>
                  <span className="fac-at-diff">{change === 'deleted' ? 'Deleted' : added === null ? 'Not text' : <><span className="sr-only">{added} lines added, {removed ?? 0} removed</span><span aria-hidden="true">{signed('+', added)} {signed('−', removed ?? 0)}</span></>}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : <EmptyState variant="inline" title="No files changed" />}
    </>
  )
}

function Others({ built, onPick }: { built: readonly Built[]; onPick: (order: string) => void }) {
  const [all, setAll] = useState(false)
  if (!built.length) return null
  return (
    <section aria-label="Other builds">
      <h3>Other builds</h3>
      <ul className="fac-work-rows">
        {(all ? built : built.slice(0, FIRST)).map(({ order, attempt }) => {
          const { words, short = words } = stageOf(order.stage, attempt.state)
          return (
            <li key={order.id}>
              <Button kind="ghost" onClick={() => onPick(order.id)}>
                <StageMark stage={order.stage} latestAttempt={attempt.state} /><span className="fac-work-name">{order.title}</span>
                <span className="fac-work-state fac-work-stage">{short}</span><span className="type-id">{order.key}</span>
              </Button>
            </li>
          )
        })}
      </ul>
      {!all && built.length > FIRST && <Button kind="ghost" size="sm" onClick={() => setAll(true)}>Show all {built.length}</Button>}
    </section>
  )
}

function Pulls({ pulls }: { pulls: readonly Pull[] }) {
  if (!pulls.length) return <EmptyState variant="compact" title="No pull requests yet" text="When you deliver a work order, its pull request shows here." />
  return (
    <ul className="fac-work-rows">
      {pulls.map(({ order, pull }) => (
        <li key={order.id}>
          <a href={pull.url} target="_blank" rel="noreferrer">
            <Icon name="openOut" /><span className="fac-work-name">{order.title}</span><span className="type-id">#{pull.number}</span><span className="fac-work-state" data-state={pull.state}>{PULL_WORDS[pull.state]}</span>
          </a>
        </li>
      ))}
    </ul>
  )
}

function Requirements({ facts: { requirements } }: { facts: HomeFacts }) {
  const revisions = useStore(s => s.factoryRevisions)
  const [all, setAll] = useState(false)
  if (!requirements.length) return <EmptyState variant="compact" title="No requirements yet" text="Ask Legan to suggest the first one, or write it yourself." />
  return (
    <>
      <ul className="fac-work-rows">
        {(all ? requirements : requirements.slice(0, FIRST)).map(one => (
          <li key={one.id}>
            <a href={hrefTo(recordPath('requirement', one.key))}>
              <Icon name="docRow" /><span className="fac-work-name">{one.title || one.key}</span><span className="fac-work-state">{specState(one, revisions).words}</span>
            </a>
          </li>
        ))}
      </ul>
      {!all && requirements.length > FIRST && <Button kind="ghost" size="sm" onClick={() => setAll(true)}>Show all {requirements.length}</Button>}
    </>
  )
}
