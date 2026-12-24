import type { AccountId, Platform, Tx } from '../../platform/index.ts'
import { nowText, type NeedsReader } from './needs.ts'
import type { Voice } from './voice.ts'
import { safeTitle } from './words.ts'

const COMMAND_TOPIC = 'bot.command'

export type Command = 'now' | 'stop'

type Item = { id: string; title: string }

export type StopWork = (accountId: AccountId) => Promise<{ stopped: Item[]; letGo: Item[] }>

type Answer = { text: string; namesItems: boolean }

const listed = (heading: string, items: readonly Item[]): string[] => (items.length ? [[heading, ...items.map(item => `• ${item.id} ${safeTitle(item.title)}`)].join('\n')] : [])

export function commandIn(text: string): Command | null {
  const [, name] = /^\/(now|stop)(?:@\w+)?$/i.exec(text.trim()) ?? []
  return name ? (name.toLowerCase() as Command) : null
}

type Asked = { accountId: AccountId; entryId: string; channel: string; command: Command }

export type Commands = { run(tx: Tx, accountId: AccountId, command: Command, message: { id: string; channel: string }): Promise<void> }

export function createCommands({ platform, voice, needs, stopWork }: { platform: Platform; voice: Voice; needs(): NeedsReader; stopWork(): StopWork | null }): Commands {
  const { db, log, outbox } = platform

  async function stop(accountId: AccountId): Promise<Answer> {
    const { stopped, letGo } = (await stopWork()?.(accountId)) ?? { stopped: [], letGo: [] }
    const groups = [...listed('Stopped:', stopped), ...listed('Your waiting messages won’t start:', letGo)]
    return groups.length ? { text: groups.join('\n\n'), namesItems: true } : { text: 'Nothing was running, so I stopped nothing.', namesItems: false }
  }

  async function now(accountId: AccountId): Promise<Answer> {
    const list = await needs().list(accountId).catch((error: unknown) => {
      log.warn('bot.needs_unread', { accountId, error })
      return null
    })
    return { text: nowText(list), namesItems: Boolean(list?.length) }
  }

  outbox.on<Asked>(COMMAND_TOPIC, async ({ key, payload: { accountId, entryId, channel, command } }) => {
    const { text, namesItems } = command === 'stop' ? await stop(accountId) : await now(accountId)
    await db.tx(tx => voice.say(tx, accountId, { key: `command:${key}`, channel, text, belongsTo: entryId, origin: namesItems ? 'outside' : 'legan' }))
  })

  return {
    async run(tx, accountId, command, message) {
      await outbox.add(tx, COMMAND_TOPIC, message.id, { accountId, entryId: message.id, channel: message.channel, command } satisfies Asked)
    },
  }
}
