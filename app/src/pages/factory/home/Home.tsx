import { useId, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Button, Composer, Icon, Tooltip, WorkSessionMark, useHotkey } from '../../../design-system/index.ts'
import { useDraft } from '../../../lib/drafts.ts'
import { hrefTo } from '../../../lib/router.ts'
import { update, useStore } from '../../../lib/store.ts'
import { ago } from '../../../lib/triage.ts'
import { actions } from '../../../shell/actions.ts'
import { belongsTo } from '../documents/model.ts'
import { ModulePanel } from '../frame/ModulePanel.tsx'
import { visits } from '../frame/recent.ts'
import { StageMark } from '../kit/marks.tsx'
import { useRecords } from '../kit/useEdits.ts'
import { buildingNow, leftOff, needsYou, starters, summary, tracks, type HomeFacts, type HomeMark, type HomeRow } from './home.ts'
import { Tracks } from './Tracks.tsx'
import './home.css'

const NONE: never[] = []

function useFacts(project: string): HomeFacts {
  const requirements = useRecords('requirements', project)
  const blueprints = useRecords('blueprints', project)
  const orders = useRecords('workOrders', project)
  const testRuns = useRecords('testRuns', project)
  const attempts = useStore(s => s.workAttempts) ?? NONE
  const deliveries = useStore(s => s.workDeliveries) ?? NONE
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const proposals = useStore(s => s.specProposals) ?? NONE
  const suggestions = useStore(s => s.factorySuggestions) ?? NONE
  const sessions = useStore(s => s.agentSessions)
  const documents = useStore(s => s.documents)
  const resources = useStore(s => s.projects.find(one => one.id === project)?.resources)
  return useMemo(() => {
    const belongs = belongsTo({ id: project, resources: resources ?? NONE }, documents)
    const here = <T extends { project?: string | null }>(list: readonly T[]) => list.filter(one => one.project === project)
    return { project, requirements, blueprints, orders, testRuns, attempts: here(attempts), deliveries, revisions: here(revisions), proposals: here(proposals), suggestions: here(suggestions), sessions: here(sessions), documents: documents.filter(one => belongs(one.id)) }
  }, [project, requirements, blueprints, orders, testRuns, attempts, deliveries, revisions, proposals, suggestions, sessions, documents, resources])
}

export function Home({ project }: { project: Project }) {
  const facts = useFacts(project.id)
  const [opened] = useState(() => visits(project.id))
  const list = useRef<HTMLDivElement>(null)
  const { waiting, building, lines, left } = useMemo(() => {
    const waiting = needsYou(facts)
    const building = buildingNow(facts)
    return { waiting, building, lines: tracks(facts), left: leftOff(facts, opened, new Set([...waiting, ...building].map(one => one.id))) }
  }, [facts, opened])
  const move = (by: 1 | -1) => {
    const links = [...list.current?.querySelectorAll<HTMLAnchorElement>('a.fac-home-row') ?? []]
    const at = links.indexOf(document.activeElement as HTMLAnchorElement)
    links[at < 0 ? 0 : Math.max(0, Math.min(links.length - 1, at + by))]?.focus()
  }
  useHotkey('j|arrowdown', () => move(1))
  useHotkey('k|arrowup', () => move(-1))
  return (
    <ModulePanel project={project} module="home">
      <div className="fac-home" ref={list}>
        <header className="fac-home-head">
          <h1>What should {project.name} do next?</h1>
          <p>{facts.requirements.length ? summary(waiting.length, building.length) : 'Say what it should do. Legan drafts it, and you decide what stays.'}</p>
        </header>
        <Ask project={project.id} facts={facts} />
        {!!waiting.length && <Section title="Needs you"><Rows rows={waiting} strong /></Section>}
        {!!building.length && <Section title="Building now"><Rows rows={building} /></Section>}
        {!!lines.length && <Section title="From requirement to pull request"><Tracks tracks={lines} /></Section>}
        {!!left.length && <Section title="Where you left off"><Rows rows={left} timed /></Section>}
      </div>
    </ModulePanel>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return <section className="fac-home-part" aria-labelledby={id}><h2 id={id}>{title}</h2>{children}</section>
}

function Mark({ mark }: { mark: HomeMark }) {
  if (mark.of === 'order') return <StageMark stage={mark.stage} latestAttempt={mark.latest} />
  return <span className="fac-mark" aria-hidden="true">{mark.of === 'icon' || mark.status === 'done' ? <Icon name={mark.of === 'icon' ? mark.icon : 'chat'} /> : <WorkSessionMark status={mark.status as Parameters<typeof WorkSessionMark>[0]['status']} />}</span>
}

function Rows({ rows, strong = false, timed = false }: { rows: readonly HomeRow[]; strong?: boolean; timed?: boolean }) {
  return (
    <ul className="fac-home-rows">
      {rows.map(row => (
        <li key={row.id}>
          <a className="fac-home-row" href={hrefTo(row.to)}>
            <Mark mark={row.mark} />
            <span className="fac-home-title">{row.title}</span>
            {row.key && <span className="type-id fac-home-key">{row.key}</span>}
            {row.step && <span className={strong ? 'fac-home-step strong' : 'fac-home-step'}>{row.step}</span>}
            {timed && <span className="fac-home-at">{ago(row.at)}</span>}
            {strong && <Icon name="chevronRight" className="fac-home-go" />}
          </a>
        </li>
      ))}
    </ul>
  )
}

function Ask({ project, facts }: { project: string; facts: HomeFacts }) {
  const [text, setText] = useDraft(`factory:${project}`)
  const pick = useStore(s => s.workView?.runWith)
  const box = useRef<HTMLDivElement>(null)
  const ModelChip = actions.ModelChip
  const send = () => {
    if (actions.askLegan?.(text.trim(), { type: 'compose', project })) setText('')
  }
  const fill = (prompt: string) => {
    setText(prompt)
    requestAnimationFrame(() => {
      const input = box.current?.querySelector('textarea')
      input?.focus()
      input?.setSelectionRange(prompt.length, prompt.length)
    })
  }
  return (
    <div className="fac-ask" ref={box}>
      <Composer label="Ask Legan about this project" placeholder="Describe a change, or ask about this project" rows={2} value={text} onChange={setText} onSubmit={send} enterSends submitLabel="Start chat"
        footerLeft={ModelChip && <ModelChip pick={pick} onPick={(agent: string, model: string) => update(s => ({ workView: { ...s.workView, runWith: { agent, model } } }) as Partial<typeof s>)} />} />
      {!text && (
        <div className="fac-ask-starts" role="group" aria-label="Ideas">
          {starters(facts).map(one => <Tooltip key={one.label} label={one.prompt}><Button size="sm" onClick={() => fill(one.prompt)}>{one.label}</Button></Tooltip>)}
        </div>
      )}
    </div>
  )
}
