import { IssueRow, VirtualList } from '../../src/design-system'

const issues = Array.from({ length: 1000 }, (_, i) => ({ id: 'MKT-' + (i + 1), title: 'Review contract ' + (i + 1) }))

export default function LongIssueList() {
  return (
    <div role="region" aria-label="Issues" tabIndex={0} style={{ height: 320, overflow: 'auto' }}>
      <VirtualList role="list" items={issues} itemKey={issue => issue.id}
        renderItem={(issue, index, position) => (
          <IssueRow key={issue.id} role="listitem" {...position} id={issue.id} title={issue.title} status="todo" />
        )} />
    </div>
  )
}
