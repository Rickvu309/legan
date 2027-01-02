import type { Project } from '../../../../../shared/index.ts'
import { Icon, SidebarItem } from '../../../design-system/index.ts'
import { officeOpen } from '../../../lib/available.ts'
import { useStore } from '../../../lib/store.ts'
import { settingsPath, TASK_NAME, TASK_SETTINGS } from '../frame/paths.ts'

const GROUPS = [
  { title: 'Project', pages: [['general', 'General'], ['phases', 'Phases'], ['labels', 'Labels'], ['modules', 'Modules']] },
  { title: 'Personal', pages: [['computers', 'Computers']] },
] as const

export function SettingsAside({ project, current }: { project: Project; current: string | null }) {
  const office = useStore(officeOpen)
  return (
    <nav aria-label="Settings" className="fac-set-list">
      {GROUPS.map(({ title, pages }) => (
        <section key={title} className="fac-chats" aria-label={title}>
          <h3>{title}</h3>
          {pages.map(([page, name]) => <SidebarItem key={page} to={settingsPath(project.id, page)} current={(current ?? 'general') === page}>{name}</SidebarItem>)}
        </section>
      ))}
      <div className="fac-set-out">
        <SidebarItem to={TASK_SETTINGS} end={office && <Icon name="openOut" size={14} className="fac-set-leaves" />}>{`${office ? TASK_NAME : 'Account'} settings`}</SidebarItem>
        <p>{office ? 'Profile, members, billing, notifications and security' : 'Profile, preferences, members and teams'}</p>
      </div>
    </nav>
  )
}
