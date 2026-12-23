import type { PullRequest } from '../../../../../shared/index.ts'
import { Icon, PropertySection, Tag, type Tone } from '../../../design-system/index.ts'

const STATES: Record<PullRequest['state'], { words: string; tone: Tone }> = {
  open: { words: 'Open', tone: 'info' },
  merged: { words: 'Merged', tone: 'review' },
  closed: { words: 'Closed', tone: 'neutral' },
}

const nameOf = (url: string): string => /github\.com\/([^/]+\/[^/]+)/.exec(url)?.[1] ?? ''

export function OrderPull({ pull: { url, number, title, state } }: { pull: PullRequest }) {
  const { words, tone } = STATES[state]
  return (
    <PropertySection title="Development" className="wo-group">
      <a className="wo-pull" href={url} target="_blank" rel="noreferrer" title={title}>
        <Icon name="railReviews" />
        <span className="wo-link-words"><span className="wo-link-name">{title}</span><span className="wo-link-meta"><span className="wo-pull-repo">{nameOf(url)}</span> #{number}</span></span>
        <Tag tone={tone}>{words}</Tag>
      </a>
    </PropertySection>
  )
}
