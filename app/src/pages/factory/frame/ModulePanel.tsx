import type { ReactNode } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Button, Crumbs, Kbd, Panel, Tooltip } from '../../../design-system/index.ts'
import { AgentButton } from '../../../shell/AgentButton.tsx'
import { MODULES, type FactoryModule } from './modules.ts'
import { spoken, type ModuleId } from './paths.ts'
import './frame.css'

type ModulePanelProps = { project: Project; module: ModuleId; title?: ReactNode; toolbar?: ReactNode; onAgent?: () => void; children: ReactNode }

export function CreateButton({ project, module, section }: { project: string; module: ModuleId; section?: string }) {
  const own = MODULES.find(one => one.id === module)
  const create: (Pick<NonNullable<FactoryModule['create']>, 'label' | 'run'> & { shortcut?: string }) | undefined = section ? own?.sections?.[section] : own?.create
  if (!create) return null
  return (
    <Tooltip label={<span className="fac-create-tip">{create.label}<Kbd>C</Kbd>{create.shortcut && <span>or</span>}</span>} {...(create.shortcut && { keys: spoken(create.shortcut) })}>
      <Button kind="primary" icon="plus" className="fac-create list-create" aria-label={create.label} onClick={() => create.run(project)}><span className="fac-create-label list-create-label">{create.label}</span></Button>
    </Tooltip>
  )
}

export function ModulePanel({ project, module, title, toolbar, onAgent, children }: ModulePanelProps) {
  const { label } = MODULES.find(one => one.id === module)!
  return (
    <Panel className="fac-module" title={title ?? <Crumbs items={[{ label }]} />} toolbar={toolbar} actions={(
      <>
        <CreateButton project={project.id} module={module} />
        {onAgent ? <AgentButton onOpen={onAgent} /> : <AgentButton context={{ type: 'project', id: project.id }} />}
      </>
    )}>
      {children}
    </Panel>
  )
}
