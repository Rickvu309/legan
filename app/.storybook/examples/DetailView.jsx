import { DetailView, PropertyList, PropertyRow, PropertySection, PriorityIcon, StatusIcon, Text } from '../../src/design-system'

export default function BriefDetail() {
  return (
    <DetailView
      header={<Text as="h1" variant="title" tone="heading">Draft the engagement letter for Halcyon</Text>}
      inspector={(
        <PropertyList>
          <PropertySection title="Properties">
            <PropertyRow icon={<StatusIcon status="in-progress" />} label="Status">In progress</PropertyRow>
            <PropertyRow icon={<PriorityIcon priority="high" />} label="Priority">High</PropertyRow>
            <PropertyRow icon="calendar" label="Due date">Jan 24</PropertyRow>
          </PropertySection>
        </PropertyList>
      )}>
      <Text as="p" variant="reading">
        Halcyon signed the intake form on Monday. The letter covers the advisory scope and the fixed fee for the first quarter.
      </Text>
    </DetailView>
  )
}
