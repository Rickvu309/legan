import type { confirmDialog } from '../../design-system/index.ts'

export async function deleteChat(confirm: typeof confirmDialog, discard: () => void) {
  if (await confirm({
    title: 'Delete chat?', body: 'You can’t recover these messages.',
    confirm: 'Delete chat', tone: 'danger',
  })) discard()
}
