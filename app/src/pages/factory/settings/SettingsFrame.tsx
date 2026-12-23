import type { ReactNode } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Crumbs, SettingsPage } from '../../../design-system/index.ts'
import { ModulePanel } from '../frame/ModulePanel.tsx'
import { settingsPath } from '../frame/paths.ts'

type FrameProps = { project: Project; title: string; description?: string; actions?: ReactNode; children: ReactNode }

export function SettingsFrame({ project, title, description, actions, children }: FrameProps) {
  return (
    <ModulePanel project={project} module="settings" title={<Crumbs items={[{ label: 'Settings', to: settingsPath(project.id) }, { label: title }]} />}>
      <SettingsPage className="fac-set" title={title} {...(description && { description })} {...(actions && { actions })}>{children}</SettingsPage>
    </ModulePanel>
  )
}
