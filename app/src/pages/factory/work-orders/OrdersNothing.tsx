import { Button, EmptyState } from '../../../design-system/index.ts'

export const OrdersNothing = ({ onClear }: { onClear: () => void }) => (
  <EmptyState variant="inline" title="No work orders match your search or filters">
    <Button size="sm" onClick={onClear}>Clear filters</Button>
  </EmptyState>
)
