import { z } from 'zod'
import { HttpError, parseId, type AccountId, type Tx } from '../../platform/index.ts'
import { sharedRuns } from '../machines/index.ts'
import type { FeedbackPick, FeedbackRead, PullFeedback, WorkAttempt, WorkSpec } from '../../../../shared/index.ts'
import type { Reader } from '../workspace/index.ts'
import { requestId } from './content.ts'
import type { Factory, Lane } from './context.ts'
import type { RunView } from '../runs/index.ts'
import { githubWords } from './prompt.ts'
import { idIn, notFound } from './store.ts'

const ask = z.object({ requestId })
export const picks = z.strictObject({ run: z.string().max(128), ids: z.array(z.string().regex(/^[ck]\d{1,2}$/)).min(1).max(50) })

const invalid = () => new HttpError(409, 'feedback_changed', 'These items don’t belong to this pull request. Read it again and choose what to send.')

async function result({ runs }: Factory, tx: Tx, { workspace, person }: Reader, attempt: WorkAttempt, number: number, id: string): Promise<FeedbackRead> {
  const key = parseId('run', id)
  const run = key && await runs.get(workspace, key, { tx })
  const work = run?.work
  if (!run || work?.action !== 'feedback' || work.order !== attempt.order || work.attempt !== attempt.n || work.repository !== attempt.repository || work.pullRequest !== number) throw invalid()
  if (run.state === 'queued' || run.state === 'running') return { waiting: run.queuedReason || 'Reading GitHub…' }
  const feedback = await runs.pullFeedback(tx, workspace, person, run.id)
  if (feedback?.number === number) {
    const comments = feedback.comments.map(item => ({ ...item, author: githubWords(item.author), ...(item.path && { path: githubWords(item.path) }), text: githubWords(item.text) }))
    const checks = feedback.checks.map(item => ({ ...item, name: githubWords(item.name), ...(item.step && { step: githubWords(item.step) }), ...(item.log && { log: githubWords(item.log) }) }))
    return { feedback: { ...feedback, comments, checks } }
  }
  return { problem: run.error || 'The read stopped. Check the computer and try again.' }
}

export async function keepPicks(factory: Factory, tx: Tx, accountId: AccountId, person: AccountId, attempt: WorkAttempt, number: number, review: string, pick: FeedbackPick): Promise<number> {
  const { feedback } = await result(factory, tx, { workspace: accountId, person }, attempt, number, pick.run)
  if (!feedback) throw invalid()
  const ids = new Set(pick.ids)
  const comments = feedback.comments.filter((_, i) => ids.has(`c${i}`))
  const checks = feedback.checks.filter((_, i) => ids.has(`k${i}`))
  if (comments.length + checks.length !== pick.ids.length) throw invalid()
  const picked = { number, head: feedback.head, readAt: feedback.readAt, comments, checks }
  await tx.query('insert into factory_github_reviews (account_id, review, picked, order_id) values ($1, $2, $3, $4)', [accountId, review, JSON.stringify(picked), attempt.order])
  return pick.ids.length
}

export async function copies(tx: Tx, accountId: AccountId, reviews: string[]): Promise<Map<string, PullFeedback>> {
  if (!reviews.length) return new Map()
  const { rows } = await tx.query<{ review: string; picked: PullFeedback }>('select review, picked from factory_github_reviews where account_id = $1 and review = any($2)', [accountId, reviews])
  return new Map(rows.map(row => [row.review, row.picked]))
}

export function createGithubReviews(factory: Factory): Lane {
  const { records, store, machines, runs, orders, requireReader, platform } = factory
  const current = async (tx: Tx, reader: Reader, id: string) => {
    const found = await records.get(reader.workspace, 'workAttempts', id, { tx })
    if (!found?.data || found.deleted) throw notFound()
    const attempt = { ...found.data, id }
    const order = await store.read(reader.workspace, 'workOrders', attempt.order, tx)
    const latest = order?.data.latestDelivery
    const delivery = latest && await records.get(reader.workspace, 'workDeliveries', latest, { tx })
    const pull = delivery && delivery.data?.pullRequest
    if (!pull || pull.state !== 'open' || pull.lost || order?.data.stage !== 'delivered' || !delivery || delivery.deleted || delivery.data?.attempt !== id) throw invalid()
    return { attempt, number: pull.number, key: order.data.key }
  }
  const markRead = async (accountId: AccountId, run: RunView): Promise<void> => {
    const { work } = run
    if (work?.action !== 'feedback' || run.state !== 'done') return
    await platform.db.tx(async tx => {
      const order = await orders.lock(tx, accountId, work.order)
      const found = order.latestDelivery ? await records.get(accountId, 'workDeliveries', order.latestDelivery, { tx }) : null
      const asker = await runs.askedBy(tx, accountId, run.id)
      if (!found?.data || found.deleted || found.data.pullRequest?.number !== work.pullRequest || !asker) return
      const delivery = { ...found.data, id: found.id }
      const pull = found.data.pullRequest
      const read = (await runs.pullFeedback(tx, accountId, asker.person, run.id))?.comments.map(one => one.at).toSorted().at(-1)
      if (read && !(pull.commentsRead && pull.commentsRead >= read)) await orders.record(tx, accountId, { delivery: { ...delivery, pullRequest: { ...pull, commentsRead: read } } })
    })
  }
  return {
    changed: markRead,
    routes(app) {
      app.post('/factory/attempts/:id/github', async c => {
        const reader = await requireReader(c)
        const { workspace, person } = reader
        const id = idIn(c)
        const input = ask.parse(await c.req.json())
        const request = `github:${id}:${records.replayKey(reader, input.requestId)}`
        const answer = await store.onceFor(reader, { liveAttempt: id }, request, async tx => {
          const { attempt, number, key } = await current(tx, reader, id)
          const work: WorkSpec = { action: 'feedback', order: attempt.order, key, attempt: attempt.n, repository: attempt.repository, pullRequest: number }
          const { machine } = await machines.followed(tx, workspace, person, attempt.target)
          const computer = (await machines.list(workspace, tx)).find(one => one.id === machine && one.owner === person)
          if (!computer) throw new HttpError(409, 'machine_revoked', 'This computer is no longer connected. Add it again to read GitHub.')
          const blocked = sharedRuns.sharedWorkBlock(computer, { kind: 'delivery', addresses: machines.addresses.inUse(workspace), ...sharedRuns.sharedJob(work) })
          if (blocked) throw new HttpError(409, blocked.reason, blocked.text)
          if (machines.tooOldFor(computer, work, [], [])) throw new HttpError(409, 'runner_outdated', `Update Legan on ${computer.name} to read GitHub, then try again.`)
          if (computer.status !== 'online' || computer.pausedAt) throw new HttpError(409, 'machine_offline', `Start or resume Legan on ${computer.name}, then try again.`)
          const run = await runs.start(workspace, { startedBy: person, projectId: attempt.project, sessionId: `github-${attempt.order}`, requestId: request, message: `Read pull request #${number}`, machineId: computer.id, work }, { tx })
          return { run: run.id }
        })
        return c.json(answer)
      })
      app.get('/factory/attempts/:id/github/:run', async c => {
        const reader = await requireReader(c)
        const id = idIn(c)
        return c.json(await store.forAction(reader, { liveAttempt: id }, async tx => {
          const { attempt, number } = await current(tx, reader, id)
          return result(factory, tx, reader, attempt, number, c.req.param('run'))
        }))
      })
      app.get('/factory/attempts/:id/github', async c => {
        const reader = await requireReader(c)
        const id = idIn(c)
        return c.json(await store.forAction(reader, { liveAttempt: id }, async tx => {
          const attempt = await records.get(reader.workspace, 'workAttempts', id, { tx })
          if (!attempt?.data || attempt.deleted) throw notFound()
          const given = attempt.data.github ?? []
          const saved = await copies(tx, reader.workspace, given.map(one => one.review))
          return { items: given.flatMap(({ review, count }) => {
            const copy = saved.get(review)
            return copy ? [...copy.comments, ...copy.checks].slice(0, count) : []
          }) }
        }))
      })
    },
  }
}
