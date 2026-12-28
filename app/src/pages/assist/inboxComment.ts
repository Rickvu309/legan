import type { InboxItem } from '../../../../shared/index.ts'

type Event = Pick<InboxItem, 'id' | 'comment'>

export const commentOpened = (events: readonly Event[], id: string | undefined): string | undefined => events.find(n => n.id === id)?.comment

export const commentAction = (n: Event, opened: string | undefined): { label: string; to: string } | null =>
  n.comment && n.id !== opened ? { label: 'Open comment', to: '/inbox/' + n.id } : null
