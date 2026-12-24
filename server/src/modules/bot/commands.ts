import type { AccountId, Platform, Tx } from '../../platform/index.ts'
import { nowText, type NeedsReader } from './needs.ts'
import { wordsOf, type Thinking, type Turns } from './turns.ts'
import type { Voice } from './voice.ts'
import { firstWords, safeTitle } from './words.ts'

const COMMAND_TOPIC = 'bot.command'

export type Command = 'now' | 'stop'

type Item = { id: string | null; title: string }

export type StopWork = (accountId: AccountId) => Promise<{ stopped: Item[]; letGo: Item[] }>

type Answer = { text: string; namesItems: boolean }

const lineOf = (item: Item): string => (item.id === null ? `“${safeTitle(item.title)}”` : `${item.id} ${safeTitle(item.title)}`)

const listed = (heading: string, lines: readonly string[]): string[] => (lines.length ? [[heading, ...lines.map(line => `• ${line}`)].join('\n')] : [])

export function commandIn(text: string): Command | null {
  const [, name] = /^\/(now|stop)(?:@\w+)?$/i.exec(text.trim()) ?? []
  return name ? (name.toLowerCase() as Command) : null
}

type Asked = { accountId: AccountId; entryId: string; channel: string; turns: string[] | null; dropped?: string[] }

export type Commands = { run(tx: Tx, accountId: AccountId, command: Command, message: { id: string; channel: string }): Promise<void> }

export function createCommands({ platform, voice, turns, thinking, needs, stopWork }: { platform: Platform; voice: Voice; turns: Turns; thinking(): Thinking | null; needs(): NeedsReader; stopWork(): StopWork | null }): Commands {
  const { db, log, outbox } = platform

  async function stop(accountId: AccountId, ended: string[], dropped: string[]): Promise<Answer> {
    for (const turn of ended) await thinking()?.stop(accountId, turn)
    const { stopped, letGo } = (await stopWork()?.(accountId)) ?? { stopped: [], letGo: [] }
    const answers = (await wordsOf(db, ended)).map(words => `My answer to “${firstWords(words)}”`)
    const groups = [...listed('Stopped:', [...answers, ...stopped.map(lineOf)]), ...listed('Your waiting messages won’t start:', [...dropped.map(words => `“${safeTitle(firstWords(words))}”`), ...letGo.map(lineOf)])]
    return { text: groups.join('\n\n') || 'Nothing was running, so I stopped nothing.', namesItems: stopped.length + letGo.length > 0 }
  }

  async function now(accountId: AccountId): Promise<Answer> {
    const list = await needs().list(accountId).catch((error: unknown) => {
      log.warn('bot.needs_unread', { accountId, error })
      return null
    })
    return { text: nowText(list), namesItems: Boolean(list?.length) }
  }

  outbox.on<Asked>(COMMAND_TOPIC, async ({ key, payload: { accountId, entryId, channel, turns: ended, dropped = [] } }) => {
    const { text, namesItems } = ended ? await stop(accountId, ended, dropped) : await now(accountId)
    await db.tx(tx => voice.say(tx, accountId, { key: `command:${key}`, channel, text, belongsTo: entryId, origin: namesItems ? 'outside' : 'legan', ownOnly: !namesItems }))
  })

  return {
    async run(tx, accountId, command, message) {
      const { turns: ended, dropped } = command === 'stop' ? await turns.close(tx, accountId) : { turns: null, dropped: [] }
      await outbox.add(tx, COMMAND_TOPIC, message.id, { accountId, entryId: message.id, channel: message.channel, turns: ended, dropped } satisfies Asked)
    },
  }
}
