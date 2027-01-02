import type { Hono } from 'hono'
import { z } from 'zod'
import type { MessagesUsed, SubagentsChat } from '../../../../shared/index.ts'
import { HttpError, type AccountId, type Env, type Platform } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { Reader } from '../workspace/index.ts'
import type { createBuilding } from './building.ts'
import type { createStop } from './stop.ts'
import { MESSAGES_PER_REQUEST } from './limits.ts'
import type { MoveSuggestions } from './moveSuggestions.ts'
import { firstRequest } from './mayWrite.ts'
import { messagesOf } from './requestUsage.ts'
import { requestIn } from './request.ts'
import type { Store } from './store.ts'
import type { Waits } from './wake.ts'
import type { Wishes } from './wishes.ts'
import type { createTalkText } from './talkText.ts'
import type { Talks } from './talks.ts'
import { CURSOR } from './talkRows.ts'
import type { createTalkStop } from './reviews.ts'

type Deps = {
  platform: Pick<Platform, 'db'>
  accounts: Pick<IdentityHandle, 'requireReader'>
  store: Store
  runs: Pick<RunsHandle, 'chats' | 'line'>
  waits: (accountId: AccountId, person: AccountId, mainSession: string) => Promise<Waits | null>
  moves: MoveSuggestions
  builds: Pick<ReturnType<typeof createBuilding>, 'shown'>
  wishes: Pick<Wishes, 'yes' | 'no' | 'shown'>
  stops: Pick<ReturnType<typeof createStop>, 'stop' | 'stopAll'> & Pick<ReturnType<typeof createTalkStop>, 'stopTalk'>
  talks: Pick<Talks, 'shown' | 'pairs' | 'earlier'>
  talkText: ReturnType<typeof createTalkText>
}

const pressed = z.object({ shows: z.string().max(64) })
const noTalk = () => new HttpError(404, 'not_here', 'This talk is no longer there.')
const notHere = () => new HttpError(404, 'not_here', 'This chat has no sub-agents.')

export function createChatRoutes({ moves, platform: { db }, accounts, store, runs, waits, wishes, talks, talkText, builds, stops }: Deps) {
  async function factsOf(workspace: AccountId, main: string, subagents: readonly string[]) {
    const all = await runs.chats.progress(db, workspace, [main, ...subagents])
    const turns = all.filter(({ sessionId }) => sessionId === main)
    const outside = all.filter(({ sessionId, isClean }) => sessionId !== main && !isClean)
    const first = turns.findIndex(({ isClean }) => !isClean)
    const ended = first > 0 ? turns[first] : undefined
    const webEnded = ended && outside.some(({ endedAt }) => endedAt && endedAt <= ended.createdAt) ? ended.runId : null
    const requestOf = requestIn(turns)
    const request = requestOf(turns.at(-1)!)
    const own = turns.filter(turn => requestOf(turn) === request).map(({ runId }) => runId)
    const { runs: started, others } = await store.runsOf(db, workspace, main, own)
    const used = await runs.chats.used(db, workspace, [...own, ...started], others)
    return { since: turns.at(-1)!.createdAt, webEnded, used }
  }

  async function messagesUsed(workspace: AccountId, session: string): Promise<MessagesUsed | null> {
    const last = (await runs.chats.newest(db, workspace, [session])).get(session)
    if (!last) return null
    const { run: request } = await firstRequest(db, runs.chats, workspace, last.runId)
    return await messagesOf(db, runs.line, workspace, request) >= MESSAGES_PER_REQUEST ? { run: last.runId, messages: MESSAGES_PER_REQUEST } : null
  }

  const startsOf = async ({ workspace, person }: Reader, main: string) => (await store.every(db, workspace, main)).starts.filter(start => start.startedBy === person)

  const isOpen = async (reader: Reader, session: string): Promise<boolean> => (await runs.chats.openChats(reader, [session])).has(session)

  async function chatOf(reader: Reader, session: string): Promise<SubagentsChat | null> {
    const { workspace, person } = reader
    if (!store.on(workspace) || !await isOpen(reader, session)) return null
    const main = await store.mainOf(db, workspace, session)
    const withTalks = await talks.shown(reader, session)
    if (main) {
      const start = (await startsOf(reader, main)).findLast(one => one.session === session)
      return start ? { subagent: { of: main, stoppedBy: start.stoppedBy }, ...withTalks } : null
    }
    const seen = await waits(workspace, person, session)
    const open = await wishes.shown(reader, session)
    const used = seen?.goesOn && seen.goesOn !== 'with_your_message' ? null : await messagesUsed(workspace, session)
    const alone = used ? { messagesUsed: used, ...withTalks } : withTalks
    const moveSuggestion = await moves.shown(reader, session)
    const offered = moveSuggestion ? { ...alone, moveSuggestion } : alone
    const wanted = open.length ? { wishes: open, ...offered } : offered
    if (!seen || (seen.asked && !seen.subagents.length)) return wanted
    const { ready, goesOn, until } = seen
    const subagents = seen.subagents.map(({ session: id, state, stoppedBy }) => ({ session: id, state, ...(stoppedBy && { stoppedBy }) }))
    const { since, ...facts } = await factsOf(workspace, session, subagents.map(one => one.session))
    const built = (await builds.shown(workspace, person, session)).map(({ withChatAt, ...one }) => ({ ...one, ...(withChatAt && withChatAt >= since && { withChat: true as const }) }))
    return { main: { subagents, ready, goesOn, until, ...facts, ...(built.length > 0 && { builds: built }) }, ...wanted }
  }

  return (app: Hono<Env>): void => {
    app.get('/subagents/chats/:id', async c => {
      const chat = await chatOf(await accounts.requireReader(c), c.req.param('id'))
      if (!chat) throw notHere()
      return c.json(chat, 200, { 'cache-control': 'no-store' })
    })
    app.post('/subagents/chats/:id/stop', async c => {
      const reader = await accounts.requireReader(c)
      const session = c.req.param('id')
      const main = await store.mainOf(db, reader.workspace, session)
      if (!main || !await isOpen(reader, session) || !(await startsOf(reader, main)).some(start => start.session === session)) throw notHere()
      return c.json({ stopped: await stops.stop(reader.workspace, reader.person, main, session, 'person') ? 1 : 0 })
    })
    app.post('/subagents/chats/:id/move-suggestions/:suggestion/dismiss', async c => {
      const reader = await accounts.requireReader(c)
      const session = c.req.param('id')
      if (!await isOpen(reader, session) || !await moves.dismiss(reader, session, c.req.param('suggestion'))) throw new HttpError(404, 'not_here', 'This suggestion is no longer available.')
      return c.json({ dismissed: true })
    })
    for (const answer of ['yes', 'no'] as const) app.post(`/subagents/chats/:id/wishes/:wish/${answer}`, async c => {
      const reader = await accounts.requireReader(c)
      const session = c.req.param('id')
      const shows = pressed.safeParse(await c.req.json().catch(() => null)).data?.shows ?? null
      const said = store.on(reader.workspace) && await isOpen(reader, session) ? await wishes[answer](reader, session, c.req.param('wish'), shows) : null
      if (!said) throw notHere()
      return c.json(said)
    })
    app.get('/subagents/talks/:talk', async c => {
      const text = await talkText(await accounts.requireReader(c), c.req.param('talk'), c.req.query('before') ?? null)
      if (!text) throw noTalk()
      return c.json(text, 200, { 'cache-control': 'no-store' })
    })
    app.get('/subagents/chats/:id/talks', async c => {
      const [reader, session, before] = [await accounts.requireReader(c), c.req.param('id'), c.req.query('before') ?? null]
      if (before !== null && !CURSOR.test(before)) throw new HttpError(400, 'invalid_request', 'Invalid input')
      if (!store.on(reader.workspace) || !await isOpen(reader, session)) throw noTalk()
      return c.json(await talks.earlier(reader, session, before), 200, { 'cache-control': 'no-store' })
    })
    app.post('/subagents/chats/:id/talks/:talk/stop', async c => {
      const reader = await accounts.requireReader(c)
      const session = c.req.param('id')
      const pair = store.on(reader.workspace) && await isOpen(reader, session) ? (await talks.pairs(reader, session)).find(({ id }) => id === c.req.param('talk')) : null
      if (!pair) throw noTalk()
      return c.json({ stopped: await stops.stopTalk(reader.workspace, pair.main, pair.asked) ? 1 : 0 })
    })
    app.post('/subagents/chats/:id/stop-all', async c => {
      const reader = await accounts.requireReader(c)
      const session = c.req.param('id')
      if (!await isOpen(reader, session) || !(await startsOf(reader, session)).length) throw notHere()
      return c.json({ stopped: await stops.stopAll(reader.workspace, reader.person, session) })
    })
  }
}
