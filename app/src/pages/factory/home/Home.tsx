import { useId, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Button, Composer, Icon, Tooltip, useHotkey } from '../../../design-system/index.ts'
import { firstAble } from '../../../lib/agent/computer.ts'
import { useDraft } from '../../../lib/drafts.ts'
import { hrefTo } from '../../../lib/router.ts'
import { update, useStore } from '../../../lib/store.ts'
import { ago } from '../../../lib/triage.ts'
import { actions } from '../../../shell/actions.ts'
import { ModulePanel } from '../frame/ModulePanel.tsx'
import { visits } from '../frame/recent.ts'
import { buildingNow, buildsIn, leftOff, needsYou, starters, summary, thingsIn, tracks, type HomeFacts, type HomeRow } from './home.ts'
import { Mark } from './Mark.tsx'
import { NEEDS_YOU } from './toNeeds.ts'
import { useFacts } from './useFacts.ts'
import { Tracks } from './Tracks.tsx'
import './home.css'

export function Home({ project }: { project: Project }) {
  const facts = useFacts(project.id)
  const [opened] = useState(() => visits(project.id))
  const list = useRef<HTMLDivElement>(null)
  const talking = useStore(s => !!s.agentPanel)
  const ask = () => list.current?.querySelector('textarea')?.focus()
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
    <ModulePanel project={project} module="home" onAgent={ask}>
      <div className="fac-home" ref={list}>
        <header className="fac-home-head">
          <h1 tabIndex={-1}>What’s next for <span>{project.name}?</span></h1>
          <p>{facts.requirements.length ? summary(thingsIn(waiting), buildsIn(building)) : 'Say what it should do. Legan drafts it, and you decide what stays.'}</p>
        </header>
        {!talking && <Ask project={project.id} facts={facts} />}
        {!!waiting.length && <Section title="Needs you" id={NEEDS_YOU}><Rows rows={waiting} strong /></Section>}
        {!!building.length && <Section title="Under way"><Rows rows={building} /></Section>}
        {!!left.length && <Section title="Where you left off"><Rows rows={left} timed /></Section>}
        {!!lines.length && <Section title="From requirement to pull request"><Tracks tracks={lines} /></Section>}
      </div>
    </ModulePanel>
  )
}

function Section({ title, id: own, children }: { title: string; id?: string; children: ReactNode }) {
  const made = useId()
  const id = own ?? made
  return <section className="fac-home-part" aria-labelledby={id}><h2 id={id} {...(own && { tabIndex: -1 })}>{title}</h2>{children}</section>
}

function Rows({ rows, strong = false, timed = false }: { rows: readonly HomeRow[]; strong?: boolean; timed?: boolean }) {
  return (
    <ul className="fac-home-rows">
      {rows.map(row => (
        <li key={row.id}>
          <a className="fac-home-row" href={hrefTo(row.to)}>
            <Mark mark={row.mark} />
            <span className="fac-home-name"><span className="fac-home-title">{row.title}</span>{row.key && <span className="type-id fac-home-key">{row.key}</span>}</span>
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
  const draft = `factory:${project}` as const
  const [text, setText] = useDraft(draft)
  const pick = useStore(s => s.workView?.runWith)
  const box = useRef<HTMLDivElement>(null)
  const { AccountLine, ModelChip, PromptExtras } = actions
  const fill = (prompt: string) => {
    setText(prompt)
    requestAnimationFrame(() => {
      const input = box.current?.querySelector('textarea')
      input?.focus()
      input?.setSelectionRange(prompt.length, prompt.length)
    })
  }
  if (!PromptExtras) return null
  return (
    <div className="fac-ask" ref={box}>
      <PromptExtras draft={draft} project={project}>{({ tools, attachments, uploading, sent, clear }) => (
        <Composer label="Ask Legan about this project" placeholder="Describe a change, or ask about this project" rows={2} value={text} onChange={setText} enterSends submitLabel="Start chat"
          submitting={uploading} attachments={attachments} footerRight={tools}
          onSubmit={() => {
            if (!actions.askLegan?.(text.trim(), { type: 'compose', project, ...sent() } as Parameters<typeof actions.askLegan>[1])) return
            setText('')
            clear()
          }}
          footerLeft={ModelChip && <ModelChip pick={pick} only={firstAble('factoryChat')} about={{ projectId: project }} onPick={(agent: string, model: string) => update(s => ({ workView: { ...s.workView, runWith: { agent, model } } }) as Partial<typeof s>)} />} />
      )}</PromptExtras>
      {AccountLine && <AccountLine pick={pick} only={firstAble('factoryChat')} about={{ projectId: project }} />}
      {!text && (
        <div className="fac-ask-starts" role="group" aria-label="Ideas">
          {starters(facts).map(one => <Tooltip key={one.label} label={one.prompt}><Button size="sm" className="fac-ask-idea" onClick={() => fill(one.prompt)}><span>{one.label}</span></Button></Tooltip>)}
        </div>
      )}
    </div>
  )
}
