import { useMemo, useRef, useState, type ReactNode } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { useHotkey } from '../../../design-system/index.ts'
import { navigate, useRoute } from '../../../lib/router.ts'
import { actions } from '../../../shell/actions.ts'
import { agentLists } from '../agents/agents.ts'
import { needsYou } from '../home/home.ts'
import { useFacts } from '../home/useFacts.ts'
import { useOneDemoComputer } from '../kit/fleet.ts'
import { FactorySidebar } from './FactorySidebar.tsx'
import { useKeptScroll } from './keptScroll.ts'
import { NeedsYouKey } from './NeedsYou.tsx'
import { moduleOrder } from './moduleOrder.ts'
import { MODULES, type FactoryModule } from './modules.ts'
import { useOffered } from './offered.ts'
import { createIn, modulePath, type ModuleId } from './paths.ts'

type FrameProps = { project: Project; module: ModuleId; section?: string | null; current: string | null; children: ReactNode }

export function FactoryFrame({ project, module, section = null, current, children }: FrameProps) {
  const facts = useFacts(project.id)
  const modules = useOffered(MODULES)
  const { ordered, off } = moduleOrder(modules, project.factoryModules)
  useOneDemoComputer()
  const { waiting, running } = useMemo(() => ({ waiting: needsYou(facts), running: agentLists(facts).running }), [facts])
  const { path, raw } = useRoute()
  const { PageBoundary } = actions
  const here = `${project.id} ${module} ${current}`
  const [away, setAway] = useState<string | null>(null)
  const entering = useRef<ModuleId | null>(null)
  useKeptScroll(path, raw === path)
  const enter = (id: ModuleId) => {
    entering.current = id
    setAway(null)
  }
  const open = (id: ModuleId) => {
    enter(id)
    navigate(modulePath(project.id, id))
  }
  return (
    <>
      <FactorySidebar project={project} module={module} current={current} waiting={waiting} running={running} main={away === here} entering={entering} onMain={() => setAway(here)} onOpen={open} onLink={enter} modules={modules} />
      {ordered.map(item => <ModuleKey hidden={off.has(item.id)} key={item.id} item={item} project={project.id} onOpen={open} />)}
      <NeedsYouKey project={project.id} />
      <CreateKey module={module} section={section} project={project.id} />
      {PageBoundary ? <PageBoundary at={raw} panel>{children}</PageBoundary> : children}
    </>
  )
}

const wholePage = { get current() { return document.body } }

function CreateKey({ module, section, project }: { module: ModuleId; section: string | null; project: string }) {
  useHotkey('c', () => createIn(MODULES, module, section)?.run(project), { within: wholePage })
  return null
}

function ModuleKey({ item, project, onOpen, hidden }: { hidden: boolean; item: FactoryModule; project: string; onOpen: (id: ModuleId) => void }) {
  useHotkey(item.key, () => onOpen(item.id), { within: wholePage, enabled: !hidden })
  useHotkey(item.create?.shortcut ?? '', () => item.create?.run(project), { within: wholePage, enabled: !!item.create })
  return null
}
