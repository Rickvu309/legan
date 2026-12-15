import { ActivityItem, ActivityTimeline, Text } from '../../src/design-system'

export default function IssueHistory() {
  return (
    <ActivityTimeline>
      <ActivityItem actorName="Lan" action="created MKT-17" icon="issue" time="9:15 AM" />
      <ActivityItem actorName="Minh" action="changed the status to In review"
        icon="statusInReview" time="9:24 AM" />
      <ActivityItem actorName="Lan" time="9:37 AM">
        <Text as="p">The revised copy is ready for legal review.</Text>
      </ActivityItem>
    </ActivityTimeline>
  )
}
