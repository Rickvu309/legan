import type { ReactNode } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Button, Crumbs, Panel } from '../../../design-system/index.ts'
import { AgentButton } from '../../../shell/AgentButton.tsx'
import { MODULES } from './modules.ts'
import type { ModuleId } from './paths.ts'

type ModulePanelProps = { project: Project; module: ModuleId; toolbar?: ReactNode; children: ReactNode }

export function ModulePanel({ project, module, toolbar, children }: ModulePanelProps) {
  const { label, create } = MODULES.find(one => one.id === module)!
  return (
    <Panel title={<Crumbs items={[{ label }]} />} toolbar={toolbar} actions={(
      <>
        {create && <Button size="sm" icon="plus" onClick={() => create.run(project.id)}>{create.label}</Button>}
        <AgentButton context={{ type: 'project', id: project.id }} />
      </>
    )}>
      {children}
    </Panel>
  )
}
