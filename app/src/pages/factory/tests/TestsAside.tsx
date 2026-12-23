import type { Project } from '../../../../../shared/index.ts'
import { SidebarItem } from '../../../design-system/index.ts'
import { useRoute } from '../../../lib/router.ts'
import { listPath } from '../kit/kinds.ts'
import { useReadyAgain } from './store.ts'
import './icons.ts'

export function TestsAside({ project }: { project: Project; current: string | null }) {
  const { path } = useRoute()
  const again = useReadyAgain(project.id)
  const runs = path.startsWith('/test-run/') || path === listPath('testRun', project.id)
  return (
    <nav aria-label="Tests">
      <SidebarItem icon="tstCases" to={listPath('testCase', project.id)} current={!runs}>Test cases</SidebarItem>
      <SidebarItem icon="tstRuns" to={listPath('testRun', project.id)} current={runs} count={again} countLabel="ready to test again">Test runs</SidebarItem>
    </nav>
  )
}
