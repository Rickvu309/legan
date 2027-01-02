import { Button, EmptyState } from './design-system/index.ts'

export function OfficeClosed() {
  return (
    <main style={{ height: '100%' }}>
      <EmptyState title="Office is in private beta" text="Your work here is kept. Use Factory for now.">
        <Button kind="primary" to="/factory">Open Factory</Button>
      </EmptyState>
    </main>
  )
}
