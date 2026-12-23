import { useMemo, useRef, useState, type ReactNode } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { useHotkey } from '../../../design-system/index.ts'
import { navigate, useRoute } from '../../../lib/router.ts'
import { needsYou, waitingIn } from '../home/home.ts'
import { useFacts } from '../home/useFacts.ts'
import { FactorySidebar } from './FactorySidebar.tsx'
import { useKeptScroll } from './keptScroll.ts'
import { MODULES, type FactoryModule } from './modules.ts'
import { createIn, modulePath, type ModuleId } from './paths.ts'

type FrameProps = { project: Project; module: ModuleId; section?: string | null; current: string | null; children: ReactNode }

export function FactoryFrame({ project, module, section = null, current, children }: FrameProps) {
  const facts = useFacts(project.id)
  const waiting = useMemo(() => waitingIn(needsYou(facts)), [facts])
  const { path, raw } = useRoute()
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
      <FactorySidebar project={project} module={module} current={current} waiting={waiting} main={away === here} entering={entering} onMain={() => setAway(here)} onOpen={open} onLink={enter} />
      {MODULES.map(item => <ModuleKey key={item.id} item={item} project={project.id} onOpen={open} />)}
      <CreateKey module={module} section={section} project={project.id} />
      {children}
    </>
  )
}

const wholePage = { get current() { return document.body } }

function CreateKey({ module, section, project }: { module: ModuleId; section: string | null; project: string }) {
  useHotkey('c', () => createIn(MODULES, module, section)?.run(project), { within: wholePage })
  return null
}

function ModuleKey({ item, project, onOpen }: { item: FactoryModule; project: string; onOpen: (id: ModuleId) => void }) {
  useHotkey(item.key, () => onOpen(item.id), { within: wholePage })
  useHotkey(item.create?.shortcut ?? '', () => item.create?.run(project), { within: wholePage, enabled: !!item.create })
  return null
}
