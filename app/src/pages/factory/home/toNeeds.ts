import { navigate } from '../../../lib/router.ts'
import { modulePath } from '../frame/paths.ts'
import { whenThere } from '../../../lib/whenThere.ts'

export const NEEDS_YOU = 'factory-needs-you'

export function toNeeds(project: string): void {
  navigate(modulePath(project))
  whenThere('.fac-home', home => {
    const heading = home.querySelector<HTMLElement>(`#${NEEDS_YOU}`) ?? home.querySelector('h1')
    if (!heading) return
    heading.scrollIntoView({ block: 'start', behavior: 'instant' })
    heading.focus({ preventScroll: true })
  })
}
