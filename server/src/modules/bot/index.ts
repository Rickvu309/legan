import type { AgentId, BotAnswering, BotState } from '../../../../shared/index.ts'
import { HttpError, whole, type AccountId, type Db, type Module, type Queryable, type Tx } from '../../platform/index.ts'
import { decks } from '../decks/index.ts'
import { documents } from '../documents/index.ts'
import { files } from '../files/index.ts'
import { identity } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { needs } from '../needs/index.ts'
import { runs } from '../runs/index.ts'
import { workspace, type Reader } from '../workspace/index.ts'
import type { AgreedTitle } from './agreed.ts'
import { commandIn, createCommands, type StopWork } from './commands.ts'
import { createButtons, SAID, type ShowChoice } from './buttons.ts'
import { answersWhen, readiness, toTalk } from './computers.ts'
import { personalRecords } from './personalRecords.ts'
import { readerFiles } from './held.ts'
import { isOwnNow } from './context.ts'
import { askedZone, ownZone, readsOf, zoneIn, type ZoneShown } from './controls.ts'
import { APP, ERASE_LOCK, answer, arrived, byRef, card, hold, holdBack, join, lockConversation, openAmong, place, readAround, readNewer, readPage, record, repliedTo, sent, shownAt, shownEntries, UNKNOWN_PLACE, withoutFiles, workspacesOf, type Answered, type EntryFile, type NewCard, type NewEntry, type Origin, type Page, type RecordEntry } from './entries.ts'
import { isAboutStopped, isQuestion, restartOf } from './asking.ts'
import { createWording, shownBy } from './documentIds.ts'
import { endsItsSend, type DropRest } from './ending.ts'
import { exportRoute } from './exporting.ts'
import { createFacts } from './facts.ts'
import { readableDocuments } from './links.ts'
import { createLive } from './live.ts'
import { readNeeds, type NeedsReader } from './needs.ts'
import { createHubOff } from './hubOff.ts'
import { createNotices, type Begun, type Reach, type Tells } from './notices.ts'
import { createReader } from './reading.ts'
import { createRemoving, type Sent } from './removing.ts'
import { searchRoute } from './searching.ts'
import { agreedTitle, createSteps, proposed, standing, type Over, type TakeWork } from './steps.ts'
import { createStops } from './stops.ts'
import { createTools } from './tools.ts'
import { createUndo, type UndoWork } from './undo.ts'
import { createTurns, type Outcome, type Pressed, type Thinking } from './turns.ts'
import { createVoice, type Partly, type Speak, type Voice } from './voice.ts'

export type { Answered, EntryFile, NewCard, NewEntry }

type Parts = { thinking: Thinking; needs: NeedsReader; speak: Speak; partly: Partly; dropRest: DropRest; stopWork: StopWork; takeWork: TakeWork; undoWork: UndoWork; over: Over; sent: Sent; typing(accountId: AccountId, channel: string): Promise<void>; tells: Tells; reach: Reach; begun: Begun; showChoice: ShowChoice }

type Route = 'command' | 'turn' | 'question' | 'needs_claude' | 'work'

export type BotHandle = {
  record(tx: Db | Tx, accountId: AccountId, entry: NewEntry): Promise<string>
  join(tx: Queryable, accountId: AccountId, key: string, more: { text: string | null; files: EntryFile[]; refs: string[]; origin: 'own' | 'outside'; at: Date }): Promise<void>
  card(tx: Queryable, accountId: AccountId, card: NewCard): Promise<{ id: string; version: number }>
  place(tx: Queryable, accountId: AccountId, keys: readonly string[], itemId: string | null): Promise<void>
  sent(tx: Queryable, accountId: AccountId, key: string, ref: string): Promise<void>
  holdBack(tx: Queryable, accountId: AccountId, key: string, why: string | null): Promise<void>
  arrived(tx: Queryable, accountId: AccountId, key: string): Promise<void>
  hold(tx: Tx, accountId: AccountId, key: string): Promise<boolean>
  withoutFiles(tx: Queryable, accountId: AccountId, key: string, but?: readonly string[]): Promise<void>
  answer(tx: Queryable, accountId: AccountId, question: string, given: string, at: Date): Promise<Answered>
  byRef(tx: Queryable, accountId: AccountId, refs: readonly string[]): Promise<{ id: string; key: string; itemId: string | null } | null>
  press(accountId: AccountId, pressed: { data: string; channel: string; ref: string }): Promise<string>
  connect(parts: Partial<Parts>): void
  isOn(accountId: AccountId): boolean
  openAmong(tx: Queryable, accountId: AccountId, keys: readonly string[]): Promise<ReadonlySet<string>>
  route(accountId: AccountId, typed: string, repliesTo?: readonly string[]): Promise<Route>
  shownAt(accountId: AccountId, entryId: string): Promise<Date | null>
  lock(tx: Tx, accountId: AccountId): Promise<unknown>
  hear(tx: Tx, accountId: AccountId, key: string, route: Route, writtenAt: Date | null, pressed?: Pressed | null): Promise<void>
  say(tx: Tx, accountId: AccountId, key: string, text: string): Promise<void>
  look(): Promise<number>
  retryLink(accountId: AccountId, item: string, key: string): Promise<string | null>
  lookAtNotices(): Promise<void>
  lookAtHubs(): Promise<void>
  begin(tx: Tx, accountId: AccountId, turnId: string): Promise<string | null>
  ended(tx: Tx, accountId: AccountId, turnId: string, outcome: Outcome, agent: AgentId): Promise<boolean>
  proposed(tx: Tx, accountId: AccountId, keys: readonly string[]): ReturnType<typeof proposed>
  standing(tx: Tx, accountId: AccountId, works: Parameters<typeof standing>[3]): Promise<boolean>
  shown(accountId: AccountId, text: string): Promise<{ text: string; titled: string[] }>
  areReadable(accountId: AccountId, documents: readonly string[]): Promise<boolean>
  endsItsSend: typeof endsItsSend
  documentsForWork: ReturnType<typeof createSteps>['documentsForWork']
  repliedRun(accountId: AccountId, key: string, byMail: string | null): Promise<string | null>
  agreedTitle(tx: Queryable | undefined, accountId: AccountId, key: string, words: string): Promise<AgreedTitle | null>
}

const LOOK_EVERY_MS = 250

const readerOf = (accountId: AccountId): Reader => ({ workspace: accountId, person: accountId })

export const bot: Module<BotHandle> = {
  name: 'bot',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const signedIn = use(identity)
    const paired = use(machines)
    const computers = { list: async (accountId: AccountId, q?: Queryable) => (await paired.list(accountId, q)).filter(c => c.owner === accountId) }
    const { db, clock, config, log } = platform
    const records = personalRecords(use(workspace))
    const every = use(needs)
    const written = use(documents)
    const work = use(runs)
    const listed = { zone: every.zone, sharedIssueNotice: every.sharedIssueNotice, list: async (accountId: AccountId) => every.list(accountId, await ownZone(db, accountId)) }
    const readable = readNeeds({ ...listed, zone: async accountId => (await ownZone(db, accountId)) ?? every.zone(accountId) }, records, work)
    const wordingOf = createWording(db, records, written)
    const shown = shownBy(wordingOf)
    const stored = use(files)
    const attachments = readerFiles({ db, identity: signedIn, records, files: stored, workspacesOf })
    const visible = async (accountId: AccountId, entries: Page['entries']) => attachments.visible(readerOf(accountId), await shownEntries(shown, accountId, entries))
    const shownPage = async (accountId: AccountId, page: Page): Promise<Page> => ({ ...page, entries: await visible(accountId, page.entries) })
    const parts: Partial<Parts> & Pick<Parts, 'needs'> = { needs: readable }
    const speak: Speak = async spoken => {
      const { accountId, text, answer: said, notice } = spoken
      const { show, titled } = await wordingOf(accountId, [text, said?.markdown ?? '', notice?.subject ?? ''])
      return parts.speak?.({ ...spoken, titled, text: show(text), answer: said && { quoted: said.quoted.map(show), markdown: show(said.markdown) }, ...(notice && { notice: { ...notice, subject: show(notice.subject) } }) })
    }
    const showChoice: ShowChoice = async asked => parts.showChoice?.({ ...asked, text: (await shown(asked.accountId, [asked.text]))(asked.text) })
    const buttons = createButtons(platform, records, () => (parts.showChoice ? showChoice : null))
    const recordEntry: RecordEntry = (tx, accountId, entry) => record(signedIn, tx, accountId, entry)
    const voice: Voice = createVoice(platform, recordEntry, records, () => (parts.speak ? speak : null), () => parts.partly ?? null, () => parts.dropRest ?? null, () => notices.mayGo, () => stops, buttons, () => turns.closeUnsent)
    const stops = createStops(platform, voice, async accountId => (await parts.reach?.(accountId)) ?? {})
    const isOn = (accountId: AccountId) => parts.thinking !== undefined && (config.bot.thread === 'on' || (config.bot.thread === 'list' && config.bot.accounts.has(accountId)))
    const outside = { platform, voice, thinking: () => parts.thinking ?? null, needs: () => parts.needs }
    const typing = (accountId: AccountId, channel: string): void => {
      if (channel !== APP) parts.typing?.(accountId, channel).catch((error: unknown) => log.debug('bot.typing_failed', { accountId, error }))
    }
    const reader = createReader({ db, records, documents: written, decks: use(decks), files: stored, work })
    const facts = createFacts(platform, recordEntry, voice)
    const over: Over = async (tx, accountId) => parts.over?.(tx, accountId)
    const steps = createSteps(platform, records, written, voice, () => parts.takeWork ?? null, over, work)
    const tools = createTools(platform, work, records, reader, steps, facts)
    const turns = createTurns({ ...outside, records, work, documents: written, names: reader, steps, buttons, computers, isOn, typing, over, shown })
    const chatTurns = work.chatTurns({ begin: turns.begin, ended: turns.ended, cleaner: turns.cleaner })
    parts.thinking = chatTurns
    const answering = async (accountId: AccountId): Promise<BotAnswering | null> => {
      const turn = await turns.answering(accountId)
      return turn && { turn: turn.turn, run: turn.running ? await chatTurns.run(accountId, turn.turn) : null }
    }
    const live = createLive(platform, signedIn, answering, visible)
    const zoneShown = async (accountId: AccountId, asked: string | undefined): Promise<ZoneShown> => ({ zone: asked === undefined ? await zoneIn(db, accountId, await parts.needs.zone(accountId)) : askedZone(asked), isAsked: asked !== undefined })
    const removing = createRemoving(platform, turns, outside.thinking, () => parts.sent ?? null)
    const notices = createNotices({ platform, identity: signedIn, record: recordEntry, work, records, voice, stops, buttons, needs: listed, readable, showChoice: () => (parts.showChoice ? showChoice : null), tells: () => parts.tells ?? null, reach: () => parts.reach ?? null, begun: () => parts.begun ?? null, dropRest: () => parts.dropRest ?? null, speak: () => (parts.speak ? speak : null) })
    const hubOff = createHubOff({ platform, identity: signedIn, record: recordEntry, voice, hubs: paired.hubsOff, work, needs: every, stops, reach: () => parts.reach ?? null, speak: () => (parts.speak ? speak : null), dropRest: () => parts.dropRest ?? null })
    const undo = createUndo(platform, signedIn, voice, buttons, () => parts.undoWork ?? null)
    const commands = createCommands({ ...outside, records, turns, pause: notices.pause, stopWork: () => parts.stopWork ?? null })

    const readyToTalk = async (accountId: AccountId, tx?: Tx) => {
      const choice = await chatTurns.choice(accountId, tx)
      if ('refused' in choice) return choice
      const { agent, routed } = choice
      const ready = readiness(await computers.list(accountId, tx), config.windowsTries.has(accountId), agent)
      return { ready, agent, routed }
    }

    let looking = false
    platform.every(LOOK_EVERY_MS, async () => {
      if (looking) return
      looking = true
      try {
        await turns.look()
      } catch (error) {
        log.warn('bot.look_failed', { error })
      } finally {
        looking = false
      }
    })

    const recordAny: RecordEntry = async (tx, accountId, entry) => {
      if (entry.author !== 'legan' || entry.origin !== 'legan' || entry.kind !== 'message') return recordEntry(tx, accountId, entry)
      const about = [...(entry.content.behind ?? []), ...(entry.itemId ? [entry.itemId] : []), ...(await reader.named(tx, accountId, entry.text ?? ''))]
      const ownOnly = entry.ownOnly ?? (entry.itemId ? await isOwnNow({ records, documents: written }, tx, accountId, entry.itemId) : undefined)
      return recordEntry(tx, accountId, { ...entry, ...(ownOnly !== undefined && { ownOnly }), content: { ...entry.content, behind: await records.withOrigins(accountId, about, { tx }) } })
    }
    return {
      erase: {
        lock: ERASE_LOCK,
        empties: [{ table: 'bot_entries', where: 'workspace_id = (select id from erasing)', set: { workspace_id: 'erased' } }],
        keeps: { bot_notice_start: 'when this server began to tell notices, one time for all accounts' },
        async stop(accountId) {
          await db.tx(tx => turns.close(tx, accountId))
          await turns.endStopped(accountId)
        },
      },
      record: (q, accountId, entry) => ('tx' in q ? q.tx(tx => recordAny(tx, accountId, entry)) : recordAny(q, accountId, entry)),
      join,
      card,
      place,
      sent: (tx, accountId, key, ref) => sent(tx, accountId, key, ref, clock.now()),
      holdBack,
      arrived,
      hold,
      withoutFiles: (tx, accountId, key, but) => withoutFiles(tx, accountId, key, clock.now(), but),
      answer,
      byRef,
      press: (accountId, pressed) => buttons.press(accountId, pressed, turns.decide, async (_, entryId, step) => (step === 'undo' ? (await undo.press(accountId, entryId)) ?? SAID.gone : notices.act(accountId, entryId, step, pressed.channel))),
      connect(more) {
        Object.assign(parts, more)
      },
      isOn,
      openAmong,
      shownAt: (accountId, entryId) => shownAt(db, accountId, entryId),
      async route(accountId, typed, repliesTo = []) {
        if (commandIn(typed)) return 'command'
        if (!isOn(accountId)) return 'work'
        if (facts.isPlain(typed) || (await facts.canUndo(accountId, typed))) return 'command'
        const choice = await readyToTalk(accountId)
        if ('refused' in choice) return 'turn'
        const { ready: { is } } = choice
        if (is === 'other_only') return 'needs_claude'
        return is === 'ready' && repliesTo.length && isQuestion(typed) && (await isAboutStopped({ db, records, work }, accountId, repliesTo)) ? 'question' : 'turn'
      },
      lock: lockConversation,
      async hear(tx, accountId, key, route, writtenAt, pressed = null) {
        await lockConversation(tx, accountId)
        const { rows } = await tx.query<{ id: string; channel: string; at: Date; text: string | null; origin: Origin; content: { files?: EntryFile[] }; belongsTo: string | null }>(`select id, channel, at, text, origin, content, ${repliedTo('e', 'e.belongs_to')} as "belongsTo" from bot_entries e where account_id = $1 and key = $2 and kind = 'message'`, [accountId, key])
        const message = rows[0]
        if (!message) return
        if (route === 'work') {
          if (message.origin === 'outside') await turns.waitLonger(tx, accountId, message.at)
          return facts.unsaved(tx, accountId, message, isOn(accountId))
        }
        if (route === 'turn' || route === 'question') return turns.hear(tx, accountId, { ...message, writtenAt, pressed })
        if (route === 'needs_claude') {
          const day = clock.now().toISOString().slice(0, 10)
          const choice = await readyToTalk(accountId, tx)
          const text = 'refused' in choice ? choice.refused.text : toTalk(choice.ready, choice.agent, choice.routed)
          await voice.say(tx, accountId, { key: `needs_claude:${accountId}:${day}`, channel: message.channel, text, belongsTo: message.id, ownOnly: true })
          return
        }
        const command = commandIn(message.text ?? '')
        if (!command) await facts.hear(tx, accountId, message, writtenAt)
        else await commands.run(tx, accountId, command, { ...message, key })
      },
      async say(tx, accountId, key, text) {
        const { rows } = await tx.query<{ id: string; channel: string }>("select id, channel from bot_entries where account_id = $1 and key = $2 and kind = 'message'", [accountId, key])
        const message = rows[0]
        if (message) await voice.say(tx, accountId, { key: `said:${message.id}`, channel: message.channel, text, belongsTo: message.id, ownOnly: true })
      },
      look: turns.look,
      retryLink: notices.retryLink,
      lookAtNotices: notices.look,
      lookAtHubs: hubOff.look,
      begin: turns.begin,
      ended: turns.ended,
      proposed: (tx, accountId, keys) => proposed(records, tx, accountId, keys),
      standing: (tx, accountId, works) => standing(records, tx, accountId, works),
      async shown(accountId, text) {
        const { show, titled } = await wordingOf(accountId, [text])
        return { text: show(text), titled }
      },
      endsItsSend,
      areReadable: async (accountId, ids) => !ids.length || (await readableDocuments({ records, documents: written }, db, accountId, ids, { fields: ['title'] })).length === ids.length,
      documentsForWork: steps.documentsForWork,
      repliedRun: async (accountId, key, byMail) => (await readsOf(db, accountId)).on ? byMail ?? (await restartOf({ db, work }, accountId, key))?.id ?? null : null,
      agreedTitle: (tx = db, accountId, key, words) => agreedTitle({ records, documents: written, shown }, tx, accountId, key, words),
      routes(app) {
        tools.routes(app)
        facts.routes(app, signedIn, isOn)
        exportRoute(app, platform, signedIn.requireAccount, zoneShown, shown)
        searchRoute(app, db, signedIn.requireAccount, shown)
        notices.routes(app)
        undo.routes(app)
        stops.routes(app)
        app.get('/bot/stream', live.stream)
        app.get('/bot/state', async ctx => {
          const accountId = await signedIn.requireAccount(ctx)
          const on = isOn(accountId)
          const until = on ? answersWhen(await chatTurns.waits(accountId), await computers.list(accountId), config.windowsTries.has(accountId))?.until ?? null : null
          return ctx.json({ account: accountId, on, until, answering: await answering(accountId), linesUp: true, ...(config.router && config.subagents.on(accountId) && { subagents: true }) } satisfies BotState, 200, { 'cache-control': 'no-store' })
        })
        stored.readingRoutes(app, '/bot/entries/:entry/files/:id', (accountId, entry, file) => attachments.allows(readerOf(accountId), entry, file))
        app.get('/bot/history', async ctx => {
          const accountId = await signedIn.requireAccount(ctx)
          const { before, after, around } = ctx.req.query()
          if ([before, after, around].filter(given => given !== undefined).length > 1) throw new HttpError(400, 'invalid_cursor', 'Send only one place in the conversation.')
          if (around !== undefined) {
            const page = await readAround(db, accountId, whole(around))
            if (!page) throw new HttpError(404, 'not_found', 'This message is deleted.')
            return ctx.json(await shownPage(accountId, page))
          }
          const page = after === undefined ? await readPage(db, accountId, before ?? null) : await readNewer(db, accountId, after)
          if (!page) throw new HttpError(400, 'invalid_cursor', UNKNOWN_PLACE)
          return ctx.json(await shownPage(accountId, page))
        })
        app.post('/bot/turns/:id/stop', async ctx => {
          const accountId = await signedIn.requireAccount(ctx)
          const turn = ctx.req.param('id')
          if (await db.tx(tx => turns.stop(tx, accountId, turn))) await parts.thinking?.stop(accountId, turn)
          return ctx.body(null, 204)
        })
        app.get('/bot/days/:day', async ctx => {
          const accountId = await signedIn.requireAccount(ctx)
          return ctx.json(await removing.onDay(accountId, ctx.req.param('day'), await zoneShown(accountId, ctx.req.query('zone'))), 200, { 'cache-control': 'no-store' })
        })
        app.delete('/bot/days/:day', async ctx => {
          const accountId = await signedIn.requireAccount(ctx)
          const zone = ctx.req.query('zone')
          if (!zone) throw new HttpError(400, 'zone_missing', 'Send the time zone the day was shown in.')
          return ctx.json(await removing.day(accountId, ctx.req.param('day'), await zoneShown(accountId, zone), ctx.req.query('seen')))
        })
        app.delete('/bot/entries/:id', async ctx => {
          const deleted = await removing.one(await signedIn.requireAccount(ctx), ctx.req.param('id'))
          if (!deleted) throw new HttpError(404, 'not_found', 'This message is already deleted.')
          return ctx.json({ deleted })
        })
        app.delete('/bot/entries', async ctx => {
          await removing.all(await signedIn.requireAccount(ctx))
          return ctx.body(null, 204)
        })
      },
    }
  },
}
