import type { BotFact } from '../../../../shared/index.ts'
import { confirmDialog, toast } from '../../design-system/index.ts'
import type { ConversationStore, Source } from './conversation.ts'

const gone = (error: unknown): boolean => (error as { status?: number }).status === 404

export const removeMessage = (id: string, source: Pick<Source, 'remove'>, store: Pick<ConversationStore, 'forget'>): Promise<boolean> => confirmDialog({
  title: 'Delete message?',
  body: 'You can’t recover this message. My replies to it and anything I remembered from it are deleted too. Its work item stays, along with any copies in Telegram or a mailbox.',
  confirm: 'Delete message',
  danger: true,
  onConfirm: async () => {
    const deleted = await source.remove(id).catch(error => {
      if (gone(error)) return []
      throw error
    })
    store.forget([id, ...deleted])
  },
})

export const removeFact = ({ id, text }: BotFact, source: Pick<Source, 'forgetFact'>, done: () => void): Promise<boolean> => confirmDialog({
  title: 'Delete what I remember?',
  body: `“${text}” Your message stays in the conversation.`,
  confirm: 'Delete',
  danger: true,
  onConfirm: async () => {
    await source.forgetFact(id).catch(error => { if (!gone(error)) throw error })
    done()
  },
})

export async function removeConversation(source: Pick<Source, 'facts' | 'removeAll'>, store: Pick<ConversationStore, 'refresh'>): Promise<boolean> {
  const facts = await source.facts().then(all => all.length, () => null)
  const memory = facts === 0 ? '' : facts === null ? ' Everything you asked me to remember is deleted too.' : ` The ${facts === 1 ? 'one thing' : `${facts} things`} you asked me to remember ${facts === 1 ? 'is' : 'are'} deleted too.`
  const done = await confirmDialog({
    title: 'Delete conversation?',
    body: `You can’t recover these messages.${memory} Work items stay. Copies in Telegram or a mailbox stay too.`,
    confirm: 'Delete conversation',
    danger: true,
    onConfirm: async () => {
      await source.removeAll()
      await store.refresh()
    },
  })
  if (done) toast('Conversation deleted')
  return done
}
