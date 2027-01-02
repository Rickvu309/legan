import { Button, Crumbs, EmptyState, Panel } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { AccountAside } from './AccountAside.tsx'

type NoticeProps = { title: string; text?: string; action: string; to?: string; onAction?: () => void }

export function Notice({ title, text, action, to, onAction }: NoticeProps) {
  return (
    <>
      <AccountAside />
      <Panel title={<Crumbs items={[{ label: 'Factory' }]} />}>
        <EmptyState title={title} text={text}><Button kind="primary" onClick={() => (to ? navigate(to) : onAction?.())}>{action}</Button></EmptyState>
      </Panel>
    </>
  )
}
