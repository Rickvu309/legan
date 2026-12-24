import type { AccountId, Platform, Tx } from '../../platform/index.ts'
import { nowText, type NeedsReader } from './needs.ts'
import type { Voice } from './voice.ts'
import { safeTitle } from './words.ts'

const COMMAND_TOPIC = 'bot.command'

export type Command = 'now' | 'stop'

export type StopWork = (accountId: AccountId) => Promise<Array<{ id: string; title: string }>>

export function commandIn(text: string): Command | null {
  const [, name] = /^\/(now|stop)(?:@\w+)?$/i.exec(text.trim()) ?? []
  return name ? (name.toLowerCase() as Command) : null
}

type Asked = { accountId: AccountId; entryId: string; channel: string; command: Command }

export type Commands = { run(tx: Tx, accountId: AccountId, command: Command, message: { id: string; channel: string }): Promise<void> }

export function createCommands({ platform, voice, needs, stopWork }: { platform: Platform; voice: Voice; needs(): NeedsReader | null; stopWork(): StopWork | null }): Commands {
  const { db, log, outbox } = platform

  async function stopped(accountId: AccountId): Promise<string> {
    const work = (await stopWork()?.(accountId)) ?? []
    return work.length ? ['Stopped:', ...work.map(item => `• ${item.id} ${safeTitle(item.title)}`)].join('\n') : 'Nothing was running, so I stopped nothing.'
  }

  async function now(accountId: AccountId): Promise<string> {
    const list = await needs()?.list(accountId).catch((error: unknown) => {
      log.warn('bot.needs_unread', { accountId, error })
      return null
    })
    return nowText(list ?? null)
  }

  outbox.on<Asked>(COMMAND_TOPIC, async ({ key, payload: { accountId, entryId, channel, command } }) => {
    const text = command === 'stop' ? await stopped(accountId) : await now(accountId)
    await db.tx(tx => voice.say(tx, accountId, { key: `command:${key}`, channel, text, belongsTo: entryId }))
  })

  return {
    async run(tx, accountId, command, message) {
      await outbox.add(tx, COMMAND_TOPIC, message.id, { accountId, entryId: message.id, channel: message.channel, command } satisfies Asked)
    },
  }
}
