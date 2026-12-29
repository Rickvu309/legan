import { Button, EmptyState } from '../../../design-system/index.ts'
import type { ModulePageProps } from '../frame/modules.ts'
import { settingsPath } from '../frame/paths.ts'
import { Computers } from './Computers.tsx'
import { SettingsFrame } from './SettingsFrame.tsx'
import { General } from './General.tsx'
import { Labels } from './Labels.tsx'
import { Modules } from './Modules.tsx'
import { Phases } from './Phases.tsx'
import './icons.ts'
import './settings.css'

export function Settings({ project, section, item }: Pick<ModulePageProps, 'project' | 'section' | 'item'>) {
  const page = section ?? 'general'
  if (page === 'general') return <General key={page} project={project} />
  if (page === 'phases') return <SettingsFrame key={page} project={project} title="Phases" description="Plan when work orders start and finish."><Phases project={project} /></SettingsFrame>
  if (page === 'labels') return <Labels key={page} project={project} />
  if (page === 'modules') return <Modules key={page} project={project} />
  if (page === 'computers') return <Computers key={item ?? 'all'} project={project} computer={item} />
  return <SettingsFrame key={page} project={project} title="Not found"><EmptyState title="Page not found" text="This page was moved or never existed."><Button kind="primary" to={settingsPath(project.id)}>Open General</Button></EmptyState></SettingsFrame>
}
