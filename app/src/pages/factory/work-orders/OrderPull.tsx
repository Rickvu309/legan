import type { PullRequest } from '../../../../../shared/index.ts'
import { Icon, PropertySection, Tag } from '../../../design-system/index.ts'
import { pullState } from './pullState.ts'

const nameOf = (url: string): string => /github\.com\/([^/]+\/[^/]+)/.exec(url)?.[1] ?? ''

export function OrderPull({ pull: { url, number, title, state } }: { pull: PullRequest }) {
  const { words, tone } = pullState(state)
  return (
    <PropertySection title="Development" className="wo-group">
      <a className="wo-pull press-row" href={url} target="_blank" rel="noreferrer" title={title}>
        <Icon name="railReviews" />
        <span className="wo-link-words"><span className="wo-link-name">{title}</span><span className="wo-link-meta"><span className="wo-pull-repo">{nameOf(url)}</span> #{number}</span></span>
        <Tag tone={tone}>{words}</Tag>
      </a>
    </PropertySection>
  )
}
