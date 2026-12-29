import { Button } from '../../../design-system/index.ts'
import type { BuildAccess } from './mayBuild.ts'
import { NOT_KNOWN } from './notOpen.ts'

export function AccessUnknown({ access: { mayBuild, failed, asking, retry } }: { access: BuildAccess }) {
  if (mayBuild !== null || !failed) return null
  return (
    <span className="ft-why">
      <span role="status" className="ft-why-says">{NOT_KNOWN}</span>
      <Button size="sm" loading={asking} onClick={retry}>Try again</Button>
    </span>
  )
}
