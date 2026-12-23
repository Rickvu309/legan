import { useMemo } from 'react'
import { Button, Crumbs, EmptyState, Panel } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { navigate } from '../../../lib/router.ts'
import { actions } from '../../../shell/actions.ts'
import { AttemptsSlot } from '../attempts/Attempts.tsx'
import { useBuild } from '../attempts/useBuild.tsx'
import type { ModulePageProps } from '../frame/modules.ts'
import { agentPath } from '../frame/paths.ts'
import { whenThere } from '../frame/whenThere.ts'
import { useFacts } from '../home/useFacts.ts'
import { recordPath } from '../kit/kinds.ts'
import { buildOf, type Build } from './agents.ts'
import { newChat } from './newChat.ts'
import './agents.css'

const NOTHING_TO_SAVE = () => Promise.resolve()

export function Agents({ project, section }: ModulePageProps) {
  const facts = useFacts(project.id)
  const build = useMemo(() => section ? buildOf(facts, section) : null, [facts, section])
  const known = useStore(s => !section || !!s.pendingWork?.[section] || s.agentSessions.some(one => one.id === section && one.project === project.id) || s.runs.some(one => one.id === section && one.project === project.id))
  const answers = useStore(s => s.runs.some(one => one.id === section))
  const { ProjectChat } = actions
  const home = agentPath(project.id)
  if (build) return <Following key={build.order.id} build={build} home={home} />
  const open = (id: string | null) => {
    if (!id) return newChat(project.id)
    navigate(agentPath(project.id, id), { replace: !section })
    whenThere(`.ap-page[data-chat="${CSS.escape(id)}"] textarea`, box => box.focus())
  }
  return (
    <Panel className="fac-agents" bodyClassName="fac-agents-body" title={<Crumbs items={[{ label: 'Agents' }]} />}>
      {!known ? <EmptyState title="Chat not found" text="It may have been deleted, or it belongs to another project."><Button kind="primary" onClick={() => newChat(project.id)}>New chat</Button></EmptyState>
        : ProjectChat && <ProjectChat key={section ?? 'new'} project={project.id} {...(section && (answers ? { chatId: section } : { session: section }))} onOpen={open} />}
    </Panel>
  )
}

function Following({ build: { order, attempts }, home }: { build: Build; home: string }) {
  const step = useBuild(order, attempts, NOTHING_TO_SAVE)
  const live = order.stage === 'queued' || order.stage === 'running' || order.stage === 'needs_input'
  const record = recordPath('workOrder', order.key)
  return (
    <Panel className="fac-agents" bodyClassName="fac-following" title={<Crumbs items={[{ label: 'Agents', to: home }, { label: order.title }]} />}
      actions={<Button icon="facWorkOrders" to={record}>Open {order.key}</Button>}>
      <div className="fac-following-col">
        {live && step && <section className="fac-following-next" aria-label="Next step"><div>{step.note}</div>{order.stage !== 'needs_input' && step.primary}</section>}
        <AttemptsSlot order={order} attempts={attempts} open={null} />
      </div>
    </Panel>
  )
}
