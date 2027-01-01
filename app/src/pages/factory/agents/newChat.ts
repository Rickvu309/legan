import { navigate } from '../../../lib/router.ts'
import { agentPath } from '../frame/paths.ts'
import { whenThere } from '../../../lib/whenThere.ts'

export function newChat(project: string): void {
  navigate(agentPath(project))
  whenThere('.ap-page[data-new] textarea', box => box.focus())
}
