import type { Project } from '../../../../../shared/index.ts'
import { SidebarItem } from '../../../design-system/index.ts'
import { useRoute } from '../../../lib/router.ts'
import { modulePath } from '../frame/paths.ts'
import { useNewCount } from './useFeedback.ts'

export function FeedbackAside({ project }: { project: Project }) {
  const { path } = useRoute()
  const themes = path.startsWith('/theme/') || path.endsWith('/themes')
  const waiting = useNewCount(project.id)
  return (
    <nav aria-label="Feedback">
      <SidebarItem icon="facFeedback" to={modulePath(project.id, 'feedback')} current={!themes} count={waiting} countLabel="new">Inbox</SidebarItem>
      <SidebarItem icon="views" to={modulePath(project.id, 'feedback', 'themes')} current={themes}>Themes</SidebarItem>
    </nav>
  )
}
