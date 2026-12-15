import { Collection, EmptyState, IssueRow, Text } from '../../design-system'
import { update, useStore } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { storeKey } from './data.js'
import feature from './feature.json'

export const routes = [
  { path: feature.to, area: 'home', layout: 'home', Component: __FEATURE__Page },
]

function __FEATURE__Page() {
  const issues = useStore(state => state.issues)
  const tab = useStore(state => state[storeKey])
  const groups = { open: [], closed: [] }
  for (const issue of issues) {
    const closed = issue.status === 'done' || issue.status === 'canceled'
    groups[closed ? 'closed' : 'open'].push(issue)
  }
  const tabs = [
    { id: 'open', label: 'Open', count: groups.open.length },
    { id: 'closed', label: 'Closed', count: groups.closed.length },
  ]
  const changeTab = value => update({ [storeKey]: value })
  const create = () => {
    changeTab('open')
    actions.newIssue()
  }

  return (
    <Collection title={<Text tone="heading" weight="medium" truncate>{feature.label}</Text>}
      label="Issue status" tabs={tabs} value={tab} onChange={changeTab}
      create={{ label: 'New issue', onClick: create }}>
      {groups[tab].length === 0 && <EmptyState illustration="issues" title={'No ' + tab + ' issues'} />}
      {groups[tab].map(issue => (
        <IssueRow key={issue.id} id={issue.id} title={issue.title} status={issue.status}
          priority={issue.priority} assignee={issue.assignee ?? null} href={'#/issue/' + issue.id} />
      ))}
    </Collection>
  )
}
