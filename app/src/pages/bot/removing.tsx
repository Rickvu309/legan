import type { BotEntry, BotFact } from '../../../../shared/index.ts'
import { confirmDialog, toast } from '../../design-system/index.ts'
import { isGone, type ConversationStore, type Source } from './conversation.ts'
import { forgetEveryFact, forgetFact } from './keptFacts.ts'
import { dateOf, localDay, whyOf } from './words.ts'

const COPIES = 'Copies in Telegram or a mailbox stay too.'

export const removeMessage = ({ id, author, itemId }: Pick<BotEntry, 'id' | 'author' | 'itemId'>, source: Pick<Source, 'remove'>, store: Pick<ConversationStore, 'forget'>): Promise<boolean> => confirmDialog({
  title: 'Delete message?',
  body: `You can’t recover this message. My replies to it and anything I remembered from it are deleted too. ${author === 'person' && itemId ? `Its issue stays, with this message’s text in it, and so do notices that show its title. ${COPIES}` : 'Copies in Telegram or a mailbox stay.'}`,
  confirm: 'Delete message',
  tone: 'danger',
  onConfirm: async () => {
    const deleted = await source.remove(id).catch(error => {
      if (isGone(error)) return []
      throw error
    })
    store.forget([id, ...deleted])
  },
})

const isChanged = (error: unknown): boolean => (error as { code?: string } | null)?.code === 'day_changed'

export async function removeDay(at: string, source: Pick<Source, 'day' | 'removeDay'>, store: Pick<ConversationStore, 'refresh'>, now: Date = new Date()): Promise<boolean> {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const name = dateOf(at, now)
  for (let changed = false; ;) {
    const shown = await source.day(localDay(at), zone).catch((error: unknown) => {
      toast(`Couldn’t load this day. ${whyOf(error)}`, { tone: 'error' })
      return null
    })
    if (!shown) return false
    if (!shown.messages) {
      toast('Nothing to delete on this day')
      await store.refresh()
      return false
    }
    const again = changed
    changed = false
    const sure = await confirmDialog({
      title: `Delete ${name}?`,
      body: `${again ? 'This day has changed, so nothing was deleted. ' : ''}You can’t recover these messages. ${shown.said}`,
      confirm: 'Delete day',
      tone: 'danger',
      onConfirm: async () => {
        await source.removeDay(shown).catch(error => {
          if (!isChanged(error)) throw error
          changed = true
        })
        if (!changed) await store.refresh()
      },
    })
    if (!sure) return false
    if (changed) continue
    toast('Day deleted')
    return true
  }
}

export const removeFact = ({ text }: BotFact, versions: readonly string[], source: Pick<Source, 'forgetFact'>, done: () => void): Promise<boolean> => confirmDialog({
  title: 'Delete what I remember?',
  body: `“${text}” ${versions.length > 1 ? 'What I remembered before you corrected it is deleted too. Your messages stay' : 'Your message stays'} in the conversation.`,
  confirm: 'Delete',
  tone: 'danger',
  onConfirm: async () => {
    for (const id of versions) await source.forgetFact(id).catch(error => { if (!isGone(error)) throw error })
    forgetFact(versions)
    done()
  },
})

export async function removeConversation(source: Pick<Source, 'facts' | 'removeAll'>, store: Pick<ConversationStore, 'refresh'>): Promise<boolean> {
  const facts = await source.facts().then(all => all.facts.length, () => null)
  const memory = facts === 0 ? '' : facts === null ? ' Everything you asked me to remember is deleted too.' : ` The ${facts === 1 ? 'one thing' : `${facts} things`} you asked me to remember ${facts === 1 ? 'is' : 'are'} deleted too.`
  const done = await confirmDialog({
    title: 'Delete conversation?',
    body: `You can’t recover these messages.${memory} Issues stay, with the text you sent. ${COPIES}`,
    confirm: 'Delete conversation',
    tone: 'danger',
    onConfirm: async () => {
      await source.removeAll()
      forgetEveryFact()
      await store.refresh()
    },
  })
  if (done) toast('Conversation deleted')
  return done
}
