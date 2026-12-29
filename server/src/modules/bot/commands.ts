import type { AccountId, Platform, Queryable, Tx } from '../../platform/index.ts'
import { nfc } from '../../platform/whole.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Pause } from './controls.ts'
import { isClosedNow } from './hidden.ts'
import { behindNeed, MOST_SHOWN, moreInLegan, nowText, type NeedsReader } from './needs.ts'
import type { Notices } from './notices.ts'
import type { Dropped } from './steps.ts'
import { wordsOf, type Thinking, type Turns } from './turns.ts'
import type { Voice } from './voice.ts'
import { firstWords, lineOf, NOTHING_STOPPED, safeTitle, type Item } from './words.ts'

const COMMAND_TOPIC = 'bot.command'

export type Command = { name: 'help' | 'now' | 'stop' | 'pause'; rest: string }

export type StopWork = (accountId: AccountId, messageKey: string) => Promise<{ stopped: Item[]; letGo: Item[] }>

type Answer = { text: string; isOwn: boolean; quotes: string[]; behind: string[] }

function listed(heading: string, said: readonly string[], items: readonly Item[]): string[] {
  const shown = items.filter(item => !item.hidden)
  const lines = [...said, ...shown.map(lineOf)]
  const more = Math.max(0, lines.length - MOST_SHOWN) + items.length - shown.length
  const all = [...lines.slice(0, MOST_SHOWN), ...(more ? [moreInLegan(more)] : [])]
  return all.length ? [[heading, ...all.map(line => `• ${line}`)].join('\n')] : []
}

export function commandIn(text: string): Command | null {
  const [, name, rest] = /^\/(help|now|stop|pause)(?:@\w+)?(?:\s+(\S[\s\S]*))?$/i.exec(text.trim()) ?? []
  if (!name) return null
  const command = { name: name.toLowerCase() as Command['name'], rest: rest?.trim().toLowerCase() ?? '' }
  if (command.name === 'stop') return meansStop(command.rest) ? command : null
  return command.rest && command.name !== 'pause' ? null : command
}

const AFTER_STOP = new Set(['please', 'now', 'it', 'this', 'that', 'all', 'everything', 'work', 'đi', 'nhé', 'ngay', 'lại', 'hết'])
const POINTS_AT_ONE = new Set(['it', 'this', 'that'])
const MOST_AFTER_STOP = 3
const STOP_ALONE = new Set(['stop', 'stop please', 'stop it', 'dừng', 'dừng lại'])

const wordsIn = (text: string): string[] => nfc(text).toLowerCase().split(/[\s,.!]+/).filter(Boolean)

function meansStop(rest: string): boolean {
  const words = wordsIn(rest)
  return words.length <= MOST_AFTER_STOP && words.every(word => AFTER_STOP.has(word))
}

export const stopsOne = ({ name, rest }: Command): boolean => name === 'stop' && wordsIn(rest).some(word => POINTS_AT_ONE.has(word))

export const isStopAlone = (text: string): boolean => STOP_ALONE.has(wordsIn(text).join(' '))

export const WHAT_STOP_DOES = 'I haven’t stopped anything. Send /stop to stop my answer, the work you started here and your waiting messages. To stop one piece of work, open it in Legan.'

export const isAnswering = async (db: Queryable, accountId: AccountId, now: Date): Promise<boolean> => (await db.query(
  `select 1 from bot_turns where account_id = $1 and state in ('waiting', 'running')
   union all select 1 from bot_entries where account_id = $1 and kind = 'question' and reason = 'step' and answered_at is null and expires_at > $2 limit 1`,
  [accountId, now],
)).rowCount > 0

const HELP_LINES = (isOn: boolean, hasNotices: boolean): string[] => [
  isOn ? 'Ask me a question, or write what you need and I start work on it.' : 'Write what you need and I start work on it.',
  '',
  '/new and your request: always a new issue',
  '/now: what needs you, what is working and what is ready to check',
  `/stop: stop ${isOn ? 'my answer, ' : ''}the work you started here and your waiting messages`,
  ...(hasNotices ? ['/pause: no notices until you send /pause off'] : []),
]

const PAUSES: Record<string, { wanted: Pause; said: string }> = {
  '': { wanted: 'until_on', said: 'No notices until you send /pause off. I still answer you here.' },
  week: { wanted: 'week', said: 'No notices for a week. I still answer you here.' },
  off: { wanted: 'off', said: 'Notices are on again.' },
}

type Asked = { accountId: AccountId; entryId: string; messageKey?: string; channel: string; turns: string[] | null; dropped?: Dropped[] }

export type Commands = { run(tx: Tx, accountId: AccountId, command: Command, message: { id: string; key: string; channel: string }): Promise<void> }

export function createCommands({ platform, records, voice, turns, thinking, needs, isOn, pause, stopWork }: { platform: Platform; records: Pick<WorkspaceHandle, 'closedRefs'>; voice: Voice; turns: Turns; thinking(): Thinking | null; needs(): NeedsReader; isOn(accountId: AccountId): boolean; pause: Notices['pause']; stopWork(): StopWork | null }): Commands {
  const { config, db, log, outbox } = platform

  async function stop(accountId: AccountId, messageKey: string, ended: string[], dropped: Dropped[]): Promise<Answer> {
    for (const turn of ended) await thinking()?.stop(accountId, turn)
    const { stopped, letGo } = (await stopWork()?.(accountId, messageKey)) ?? { stopped: [], letGo: [] }
    const heard = await wordsOf(db, ended)
    const keys = letGo.flatMap(item => item.key ?? [])
    const { rows } = await db.query<{ id: string; key: string; text: string | null; at: Date }>('select id, key, text, at from bot_entries where account_id = $1 and (id = any($2) or key = any($3)) order by at, seq', [accountId, dropped.flatMap(({ entries }) => entries), keys])
    const answers = heard.map(({ text }) => `My answer to “${firstWords(text)}”`)
    const steps = await Promise.all(dropped.map(async ({ entries, item }) => {
      const said = rows.filter(row => entries.includes(row.id) && row.text)
      const items = item === null ? [] : [item]
      return { words: said.map(row => row.text).join('\n'), items, isHidden: await isClosedNow(records, accountId, said.map(({ at }) => ({ at, ids: items }))) }
    }))
    const quoted = steps.filter(step => step.words && !step.isHidden)
    const counted = steps.flatMap((step): Item[] => (step.words && step.isHidden ? [{ id: null, title: '', hidden: true }] : []))
    const groups = [...listed('Stopped:', answers, stopped), ...listed('Your waiting messages won’t start:', quoted.map(({ words }) => `“${safeTitle(firstWords(words))}”`), [...letGo, ...counted])]
    return { text: groups.join('\n\n') || NOTHING_STOPPED, isOwn: !groups.length, quotes: [...new Set([...heard, ...rows].map(row => row.id))], behind: [...new Set([...[...stopped, ...letGo].flatMap(item => item.id ?? []), ...quoted.flatMap(({ items }) => items)])] }
  }

  async function now(accountId: AccountId): Promise<Answer> {
    const list = await needs().list(accountId).catch((error: unknown) => {
      log.warn('bot.needs_unread', { accountId, error })
      return null
    })
    return { text: nowText(list), isOwn: !list?.length, quotes: [], behind: [...new Set((list ?? []).filter(need => !need.hidden).map(behindNeed).flatMap(({ issues, documents }) => [...issues, ...documents]))] }
  }

  outbox.on<Asked>(COMMAND_TOPIC, async ({ key, payload: { accountId, entryId, messageKey = key, channel, turns: ended, dropped = [] } }) => {
    const { text, isOwn, quotes, behind } = ended ? await stop(accountId, messageKey, ended, dropped) : await now(accountId)
    await db.tx(async tx => {
      if (!(await tx.query('select 1 from bot_entries where id = $1 for key share', [entryId])).rowCount) return
      await voice.say(tx, accountId, { key: `command:${key}`, channel, text, belongsTo: entryId, quotes, behind, origin: isOwn ? 'legan' : 'outside', ownOnly: isOwn })
    })
  })

  return {
    async run(tx, accountId, { name, rest }, message) {
      if (name === 'help') {
        await voice.say(tx, accountId, { key: `command:${message.id}`, channel: message.channel, text: HELP_LINES(isOn(accountId), config.bot.notices).join('\n'), belongsTo: message.id, ownOnly: true })
        return
      }
      if (name === 'pause') {
        const known = PAUSES[rest]
        if (known) await pause(tx, accountId, known.wanted)
        await voice.say(tx, accountId, { key: `command:${message.id}`, channel: message.channel, text: known?.said ?? 'Send /pause to stop notices, /pause week to stop them for a week, or /pause off to get them again.', belongsTo: message.id, ownOnly: true })
        return
      }
      const { turns: ended, dropped } = name === 'stop' ? await turns.close(tx, accountId, message.id) : { turns: null, dropped: [] }
      await outbox.add(tx, COMMAND_TOPIC, message.id, { accountId, entryId: message.id, messageKey: message.key, channel: message.channel, turns: ended, dropped } satisfies Asked)
    },
  }
}
