import type { confirmDialog } from '../../design-system/index.ts'

export async function deleteChat(confirm: typeof confirmDialog, discard: () => void) {
  if (await confirm({
    title: 'Delete conversation?', body: 'You can’t recover these messages.',
    confirm: 'Delete conversation', tone: 'danger',
  })) discard()
}
