import { Avatar, Inline, Stack, StatusIcon, Text } from '../index.ts'

const issues = [
  { title: 'Draft the launch email', status: 'in-progress', assignee: 'mv' },
  { title: 'Review pricing', status: 'todo', assignee: 'ln' },
  { title: 'Confirm the release date', status: 'todo', assignee: 'mv' },
]

export interface IssueListProps {
  mine?: boolean
  alphabetical?: boolean
}

export function IssueList({ mine, alphabetical }: IssueListProps) {
  const visible = issues.filter(issue => !mine || issue.assignee === 'mv')
  if (alphabetical) visible.sort((a, b) => a.title.localeCompare(b.title))
  return (
    <Stack as="ul" gap={0} aria-label={mine ? 'Assigned to me' : 'All issues'}>
      {visible.map(issue => (
        <Inline as="li" key={issue.title} gap={2} style={{ minHeight: 'var(--row-height)' }}>
          <StatusIcon status={issue.status} />
          <Text tone="heading">{issue.title}</Text>
          <span className="spacer" />
          <Avatar size={18} id={issue.assignee} />
        </Inline>
      ))}
    </Stack>
  )
}
