import type { AccountId, Platform, Tx } from '../../platform/index.ts'
import { nowText, type NeedsReader } from './needs.ts'
import { wordsOf, type Thinking, type Turns } from './turns.ts'
import type { Voice } from './voice.ts'
import { firstWords, safeTitle } from './words.ts'

const COMMAND_TOPIC = 'bot.command'
const WEEK_MS = 7 * 24 * 60 * 60_000

export type Command = { name: 'now' | 'stop' | 'pause'; rest: string }

export type StopWork = (accountId: AccountId) => Promise<Array<{ id: string; title: string }>>

export function commandIn(text: string): Command | null {
  const [, name, rest] = /^\/(now|stop|pause)(?:@\w+)?(?:\s+(\S[\s\S]*))?$/i.exec(text.trim()) ?? []
  return name ? { name: name.toLowerCase() as Command['name'], rest: rest?.trim().toLowerCase() ?? '' } : null
}

type Asked = { accountId: AccountId; entryId: string; channel: string; turns: string[] | null }

export type Commands = { run(tx: Tx, accountId: AccountId, command: Command, message: { id: string; channel: string; at: Date }): Promise<void> }

async function pause(tx: Tx, accountId: AccountId, rest: string, at: Date): Promise<string> {
  if (rest && rest !== 'week' && rest !== 'off') return 'Send /pause to stop notices, /pause week to stop them for a week, or /pause off to get them again.'
  const until = rest === 'week' ? new Date(at.getTime() + WEEK_MS) : null
  await tx.query(
    `insert into bot_people (account_id, paused_at, paused_until) values ($1, $2, $3)
     on conflict (account_id) do update set paused_at = excluded.paused_at, paused_until = excluded.paused_until`,
    [accountId, rest === 'off' ? null : at, until],
  )
  if (rest === 'off') return 'Notices are on again.'
  return `${until ? 'No notices for a week.' : 'No notices until you send /pause off.'} I still answer you here.`
}

export function createCommands({ platform, voice, turns, thinking, needs, stopWork }: { platform: Platform; voice: Voice; turns: Turns; thinking(): Thinking | null; needs(): NeedsReader | null; stopWork(): StopWork | null }): Commands {
  const { db, log, outbox } = platform

  async function stopped(accountId: AccountId, ended: string[]): Promise<string> {
    for (const turn of ended) await thinking()?.stop(accountId, turn)
    const work = (await stopWork()?.(accountId)) ?? []
    const lines = [...(await wordsOf(db, ended)).map(words => `My answer to “${firstWords(words)}”`), ...work.map(item => `${item.id} ${safeTitle(item.title)}`)]
    return lines.length ? ['Stopped:', ...lines.map(line => `• ${line}`)].join('\n') : 'Nothing was running, so I stopped nothing.'
  }

  async function now(accountId: AccountId): Promise<string> {
    const list = await needs()?.list(accountId).catch((error: unknown) => {
      log.warn('bot.needs_unread', { accountId, error })
      return null
    })
    return nowText(list ?? null)
  }

  outbox.on<Asked>(COMMAND_TOPIC, async ({ key, payload: { accountId, entryId, channel, turns: ended } }) => {
    const text = ended ? await stopped(accountId, ended) : await now(accountId)
    await db.tx(tx => voice.say(tx, accountId, { key: `command:${key}`, channel, text, belongsTo: entryId }))
  })

  return {
    async run(tx, accountId, { name, rest }, message) {
      if (name === 'pause') {
        await voice.say(tx, accountId, { key: `command:${message.id}`, channel: message.channel, text: await pause(tx, accountId, rest, message.at), belongsTo: message.id })
        return
      }
      const ended = name === 'stop' ? await turns.close(tx, accountId) : null
      await outbox.add(tx, COMMAND_TOPIC, message.id, { accountId, entryId: message.id, channel: message.channel, turns: ended } satisfies Asked)
    },
  }
}
