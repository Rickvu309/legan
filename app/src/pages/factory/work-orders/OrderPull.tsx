import type { PullRequest } from '../../../../../shared/index.ts'
import { Icon, PropertySection, Tag } from '../../../design-system/index.ts'
import { pullState } from './pullState.ts'

const nameOf = (url: string): string => /github\.com\/([^/]+\/[^/]+)/.exec(url)?.[1] ?? ''

const Words = ({ title, repository, number }: { title: string; repository: string; number: string }) => (
  <>
    <Icon name="railReviews" />
    <span className="wo-link-words"><span className="wo-link-name">{title}</span><span className="wo-link-meta"><span className="wo-pull-repo">{repository}</span> {number}</span></span>
  </>
)

export function OrderPull({ pull: { url, number, title, state } }: { pull: PullRequest }) {
  const { words, tone } = pullState(state)
  return (
    <PropertySection title="Development" className="wo-group">
      <a className="wo-pull press-row" href={url} target="_blank" rel="noreferrer" title={title}>
        <Words title={title} repository={nameOf(url)} number={`#${number}`} />
        <Tag tone={tone}>{words}</Tag>
      </a>
    </PropertySection>
  )
}

export function OpeningPull({ title, repository }: { title: string; repository: string }) {
  return (
    <PropertySection title="Development" className="wo-group">
      <div className="wo-pull" data-opening>
        <Words title={title} repository={repository} number="#…" />
        <Tag tone="neutral">Opening</Tag>
      </div>
    </PropertySection>
  )
}
