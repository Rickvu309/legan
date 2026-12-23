import { PriorityIcon, Tag } from '../../src/design-system'

export default function WorkOrderTags() {
  return (
    <>
      <Tag tone="review" icon="statusInReview">In review</Tag>
      <Tag iconNode={<PriorityIcon priority="high" />}>High</Tag>
      <Tag>3 of 5 criteria</Tag>
    </>
  )
}
