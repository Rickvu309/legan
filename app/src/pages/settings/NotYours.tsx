import { EmptyState } from '../../design-system/index.ts'

export const NotYours = ({ text = 'Only the workspace owner can manage email and Telegram connections.' }: { text?: string }) =>
  <EmptyState title="You can’t open this page" text={text} />
