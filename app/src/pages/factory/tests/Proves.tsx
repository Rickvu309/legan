import type { Requirement } from '../../../../../shared/index.ts'
import { Icon } from '../../../design-system/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { recordPath } from '../kit/kinds.ts'
import './tests.css'

export const Proves = ({ requirement, criterion }: { requirement: Pick<Requirement, 'key' | 'title'>; criterion: string | null }) => (
  <a className="tst-proves" href={hrefTo(recordPath('requirement', requirement.key))}><Icon name="facRequirements" /><span>{requirement.title}</span>{criterion && <> <span className="tst-proves-criterion">{criterion}</span></>}</a>
)
