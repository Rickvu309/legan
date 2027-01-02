import { Button, Crumbs, EmptyState, Frame, Panel } from './design-system/index.ts'

export function OfficeClosed() {
  return (
    <Frame>
      <Panel title={<Crumbs items={[{ label: 'Office' }]} />}>
        <EmptyState title="Office is in private beta" text="Your work here is kept. Use Factory for now.">
          <Button kind="primary" to="/factory">Open Factory</Button>
        </EmptyState>
      </Panel>
    </Frame>
  )
}
