import { Timeline, TimelineBar, TimelineRow } from '../../src/design-system'

export default function RolloutSchedule() {
  return (
    <Timeline columns={['Jan', 'Feb', 'Mar']} todayPercent={44}>
      <TimelineRow label="Pricing page">
        <TimelineBar tone="muted" label="Design" startPercent={5} widthPercent={57} progress={70} />
      </TimelineRow>
      <TimelineRow label="Q1 launch">
        <TimelineBar tone="muted" label="Release" startPercent={40} widthPercent={58} progress={10} />
      </TimelineRow>
    </Timeline>
  )
}
