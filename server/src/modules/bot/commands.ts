import type { AccountId, Platform, Tx } from '../../platform/index.ts'
import type { Pause } from './controls.ts'
import { moreInLegan, nowText, type NeedsReader } from './needs.ts'
import type { Notices } from './notices.ts'
import { wordsOf, type Thinking, type Turns } from './turns.ts'
import type { Voice } from './voice.ts'
import { firstWords, safeTitle } from './words.ts'

const COMMAND_TOPIC = 'bot.command'

export type Command = { name: 'now' | 'stop' | 'pause'; rest: string }

type Item = { id: string | null; title: string; key?: string; hidden?: true }

export type StopWork = (accountId: AccountId) => Promise<{ stopped: Item[]; letGo: Item[] }>

type Answer = { text: string; namesItems: boolean; quotes: string[] }

const lineOf = (item: Item): string => (item.id === null ? `“${safeTitle(item.title)}”` : `${item.id} ${safeTitle(item.title)}`)

const itemLines = (items: readonly Item[]): string[] => {
  const hidden = items.filter(item => item.hidden).length
  return [...items.filter(item => !item.hidden).map(lineOf), ...(hidden ? [moreInLegan(hidden)] : [])]
}

const listed = (heading: string, lines: readonly string[]): string[] => (lines.length ? [[heading, ...lines.map(line => `• ${line}`)].join('\n')] : [])

export function commandIn(text: string): Command | null {
  const [, name, rest] = /^\/(now|stop|pause)(?:@\w+)?(?:\s+(\S[\s\S]*))?$/i.exec(text.trim()) ?? []
  if (!name) return null
  const command = { name: name.toLowerCase() as Command['name'], rest: rest?.trim().toLowerCase() ?? '' }
  return command.rest && command.name !== 'pause' ? null : command
}

const PAUSES: Record<string, { wanted: Pause; said: string }> = {
  '': { wanted: 'until_on', said: 'No notices until you send /pause off. I still answer you here.' },
  week: { wanted: 'week', said: 'No notices for a week. I still answer you here.' },
  off: { wanted: 'off', said: 'Notices are on again.' },
}

type Asked = { accountId: AccountId; entryId: string; channel: string; turns: string[] | null; steps?: string[][] }

export type Commands = { run(tx: Tx, accountId: AccountId, command: Command, message: { id: string; channel: string }): Promise<void> }

export function createCommands({ platform, voice, turns, thinking, needs, pause, stopWork }: { platform: Platform; voice: Voice; turns: Turns; thinking(): Thinking | null; needs(): NeedsReader; pause: Notices['pause']; stopWork(): StopWork | null }): Commands {
  const { db, log, outbox } = platform

  async function stop(accountId: AccountId, ended: string[], dropped: string[][]): Promise<Answer> {
    for (const turn of ended) await thinking()?.stop(accountId, turn)
    const { stopped, letGo } = (await stopWork()?.(accountId)) ?? { stopped: [], letGo: [] }
    const heard = await wordsOf(db, ended)
    const keys = letGo.flatMap(item => item.key ?? [])
    const { rows } = await db.query<{ id: string; key: string; text: string | null }>('select id, key, text from bot_entries where account_id = $1 and (id = any($2) or key = any($3)) order by at, seq', [accountId, dropped.flat(), keys])
    const answers = heard.map(({ text }) => `My answer to “${firstWords(text)}”`)
    const steps = dropped.map(ids => rows.flatMap(row => (ids.includes(row.id) && row.text ? [row.text] : [])).join('\n')).filter(Boolean)
    const groups = [...listed('Stopped:', [...answers, ...itemLines(stopped)]), ...listed('Your waiting messages won’t start:', [...steps.map(words => `“${safeTitle(firstWords(words))}”`), ...itemLines(letGo)])]
    return { text: groups.join('\n\n') || 'Nothing was running, so I stopped nothing.', namesItems: stopped.length + letGo.length > 0, quotes: [...new Set([...heard, ...rows].map(row => row.id))] }
  }

  async function now(accountId: AccountId): Promise<Answer> {
    const list = await needs().list(accountId).catch((error: unknown) => {
      log.warn('bot.needs_unread', { accountId, error })
      return null
    })
    return { text: nowText(list), namesItems: Boolean(list?.length), quotes: [] }
  }

  outbox.on<Asked>(COMMAND_TOPIC, async ({ key, payload: { accountId, entryId, channel, turns: ended, steps = [] } }) => {
    const { text, namesItems, quotes } = ended ? await stop(accountId, ended, steps) : await now(accountId)
    await db.tx(async tx => {
      if (!(await tx.query('select 1 from bot_entries where id = $1 for key share', [entryId])).rowCount) return
      await voice.say(tx, accountId, { key: `command:${key}`, channel, text, belongsTo: entryId, quotes, origin: namesItems ? 'outside' : 'legan', ownOnly: !namesItems })
    })
  })

  return {
    async run(tx, accountId, { name, rest }, message) {
      if (name === 'pause') {
        const known = PAUSES[rest]
        if (known) await pause(tx, accountId, known.wanted)
        await voice.say(tx, accountId, { key: `command:${message.id}`, channel: message.channel, text: known?.said ?? 'Send /pause to stop notices, /pause week to stop them for a week, or /pause off to get them again.', belongsTo: message.id, ownOnly: true })
        return
      }
      const { turns: ended, dropped } = name === 'stop' ? await turns.close(tx, accountId) : { turns: null, dropped: [] }
      await outbox.add(tx, COMMAND_TOPIC, message.id, { accountId, entryId: message.id, channel: message.channel, turns: ended, steps: dropped } satisfies Asked)
    },
  }
}
