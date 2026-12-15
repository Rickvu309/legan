import { SkeletonRow, Stack } from '../../src/design-system'

export default function LoadingIssues() {
  return (
    <Stack gap={0} style={{ width: 480 }} role="status" aria-label="Loading issues">
      <SkeletonRow titleWidth="58%" />
      <SkeletonRow titleWidth="42%" />
      <SkeletonRow titleWidth="51%" />
    </Stack>
  )
}
