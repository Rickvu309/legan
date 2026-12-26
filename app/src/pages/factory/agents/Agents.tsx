import { useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { Button, Crumbs, DURATION, EASE, EmptyState, Panel, Tooltip, reduced } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { navigate, useRoute } from '../../../lib/router.ts'
import { actions } from '../../../shell/actions.ts'
import { AttemptsSlot } from '../attempts/Attempts.tsx'
import { useBuild } from '../attempts/useBuild.tsx'
import type { ModulePageProps } from '../frame/modules.ts'
import { agentPath } from '../frame/paths.ts'
import { whenThere } from '../frame/whenThere.ts'
import { useFacts } from '../home/useFacts.ts'
import type { HomeFacts } from '../home/home.ts'
import { recordPath } from '../kit/kinds.ts'
import { buildOf, type Build } from './agents.ts'
import { newChat } from './newChat.ts'
import { isShown, Workspace } from './Workspace.tsx'
import './agents.css'

const NOTHING_TO_SAVE = () => Promise.resolve()

function moveBox(from: number | undefined, box: HTMLElement | null) {
  if (from === undefined || !box || reduced()) return
  const by = from - box.getBoundingClientRect().top
  if (Math.abs(by) > 1) box.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: DURATION.slow, easing: EASE.out })
}

export function Agents({ project, section }: ModulePageProps) {
  const facts = useFacts(project.id)
  const build = useMemo(() => section ? buildOf(facts, section) : null, [facts, section])
  const known = useStore(s => !section || !!s.pendingWork?.[section] || s.agentSessions.some(one => one.id === section && one.project === project.id) || s.runs.some(one => one.id === section && one.project === project.id))
  const answers = useStore(s => s.runs.some(one => one.id === section))
  const { ProjectChat } = actions
  const home = agentPath(project.id)
  if (build) return <Studio key={build.order.id} facts={facts} project={project.id} section={section} following={build.order.id} name="Build" title={<Crumbs items={[{ label: 'Agents', to: home }, { label: build.order.title }]} />}
    actions={<HeadButton label={`Open ${build.order.key}`} icon="facWorkOrders" to={recordPath('workOrder', build.order.key)} />}><Following build={build} /></Studio>
  const open = (id: string | null) => {
    if (!id) return newChat(project.id)
    const was = document.querySelector('.ap-page[data-new] .ap-foot')?.getBoundingClientRect().top
    navigate(agentPath(project.id, id), { replace: !section })
    whenThere(`.ap-page[data-chat="${CSS.escape(id)}"] textarea`, box => {
      box.focus({ preventScroll: true })
      moveBox(was, box.closest('.ap-foot'))
    })
  }
  return (
    <Studio facts={facts} project={project.id} section={section} following={null} name="Chat" title={<Crumbs items={[{ label: 'Agents' }]} />}>
      {!known ? <EmptyState title="Chat not found" text="It may have been deleted, or it belongs to another project."><Button kind="primary" onClick={() => newChat(project.id)}>New chat</Button></EmptyState>
        : ProjectChat && <ProjectChat key={section ?? 'new'} project={project.id} {...(section && (answers ? { chatId: section } : { session: section }))} onOpen={open} />}
    </Studio>
  )
}

function HeadButton({ label, className = '', ...button }: ComponentProps<typeof Button> & { label: string }) {
  const words = useRef<HTMLSpanElement>(null)
  return (
    <Tooltip label={() => words.current && getComputedStyle(words.current).position === 'absolute' ? label : ''}>
      <Button {...button} className={`fac-studio-act ${className}`} aria-label={label}><span ref={words} className="fac-studio-label">{label}</span></Button>
    </Tooltip>
  )
}

type StudioProps = { facts: HomeFacts; project: string; section: string | null; following: string | null; name: string; title: ReactNode; actions?: ReactNode; children: ReactNode }

function Studio({ facts, project, section, following, name, title, actions: own, children }: StudioProps) {
  const { query } = useRoute()
  const path = agentPath(project, section ?? '')
  const asked = isShown(query['show']) ? query['show'] : null
  const [last, setLast] = useState(asked)
  useEffect(() => { if (asked) setLast(asked) }, [asked])
  const builds = facts.attempts.length > 0
  const anything = builds || facts.requirements.length > 0
  const tab = asked ?? last ?? (builds ? 'review' : 'requirements')
  return (
    <Panel className="fac-agents" bodyClassName="fac-studio" title={title} actions={(
      <>
        {own}
        {anything && <HeadButton label={asked ? name : 'Workspace'} kind="ghost" className="fac-studio-turn" icon={asked ? 'chat' : 'sidebar'} onClick={() => navigate(asked ? path : `${path}?show=${tab}`)} />}
      </>
    )}>
      <div className="fac-panes" data-workspace={!!asked || undefined} data-alone={!anything || undefined}>
        <div className="fac-pane">{children}</div>
        {anything && <Workspace facts={facts} following={following} tab={tab} onTab={next => navigate(`${path}?show=${next}`, { replace: true })} />}
      </div>
    </Panel>
  )
}

function Following({ build: { order, attempts } }: { build: Build }) {
  const step = useBuild(order, attempts, NOTHING_TO_SAVE)
  const live = order.stage === 'queued' || order.stage === 'running' || order.stage === 'needs_input'
  return (
    <div className="fac-following">
      <div className="fac-following-col">
        {live && step && <section className="fac-following-next" aria-label="Next step"><div>{step.note}</div>{order.stage !== 'needs_input' && step.primary}</section>}
        <AttemptsSlot order={order} attempts={attempts} open={null} />
      </div>
    </div>
  )
}
