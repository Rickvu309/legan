import type { ReactNode } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Button, Crumbs, Kbd, Panel, Tooltip } from '../../../design-system/index.ts'
import { AgentButton } from '../../../shell/AgentButton.tsx'
import { MODULES } from './modules.ts'
import { spoken, type ModuleId } from './paths.ts'
import './frame.css'

type ModulePanelProps = { project: Project; module: ModuleId; toolbar?: ReactNode; onAgent?: () => void; children: ReactNode }

export function CreateButton({ project, module }: { project: string; module: ModuleId }) {
  const create = MODULES.find(one => one.id === module)?.create
  if (!create) return null
  return (
    <Tooltip label={<span className="fac-create-tip">{create.label}<Kbd>C</Kbd><span>or</span></span>} keys={spoken(create.shortcut)}>
      <Button kind="primary" icon="plus" className="fac-create" onClick={() => create.run(project)}><span className="fac-create-label">{create.label}</span></Button>
    </Tooltip>
  )
}

export function ModulePanel({ project, module, toolbar, onAgent, children }: ModulePanelProps) {
  const { label } = MODULES.find(one => one.id === module)!
  return (
    <Panel className="fac-module" title={<Crumbs items={[{ label }]} />} toolbar={toolbar} actions={(
      <>
        <CreateButton project={project.id} module={module} />
        {onAgent ? <AgentButton onOpen={onAgent} /> : <AgentButton context={{ type: 'project', id: project.id }} />}
      </>
    )}>
      {children}
    </Panel>
  )
}
