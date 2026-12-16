import { Button, DesignSystemProvider, EmptyState } from './design-system'

export function Unavailable() {
  return (
    <DesignSystemProvider>
      <main style={{ height: '100%' }}>
        <EmptyState title="Legan can’t be reached" text="Check your connection, then try again.">
          <Button kind="primary" autoFocus onClick={() => location.reload()}>Try again</Button>
        </EmptyState>
      </main>
    </DesignSystemProvider>
  )
}
