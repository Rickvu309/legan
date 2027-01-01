import type { ActivityItem, AgentSession } from '../../../../shared/index.ts'

export type Thread = { id: string; skipFirstPrompt: boolean; time: string | undefined; at: string | undefined }

export function commentPrompt(text: string): string | undefined {
  if (!/@legan\b/i.test(text)) return
  return text.replace(/@legan\b/gi, '').replace(/\s+/g, ' ').trim() || text
}

const shortened = '\n\n_This text is shortened here, because the conversation is very long._'

function shortenedFrom(body: string, question: string): boolean {
  return body.endsWith(shortened) && question.length > body.length &&
    body === question.slice(0, 2000).replace(/[\uD800-\uDBFF]$/, '') + shortened
}

type Question = { comment: ActivityItem; text: string }

function pendingMessage(input: unknown) {
  return input && typeof input === 'object' && 'message' in input && typeof input.message === 'string' ? input.message : undefined
}

export function threadSessions(feed: ActivityItem[], sessions: Pick<AgentSession, 'id' | 'activities' | 'creator'>[], pending: Record<string, { input?: unknown }> = {}) {
  const byId = new Map(sessions.map(session => [session.id, session]))
  const of: Record<string, Thread> = {}, started = new Set<string>()
  const questions: Question[] = []
  for (const item of feed) {
    if (item.kind === 'comment' && item.who !== 'legan' && !item.session && !item.unsent) {
      const text = item.text?.trim()
      const prompt = text && (item.unsent === null ? text : commentPrompt(text))
      if (prompt) questions.push({ comment: item, text: prompt })
    }
    if (item.kind !== 'session' || !item.session || started.has(item.session)) continue
    const session = byId.get(item.session)
    const prompt = session?.activities.find(a => a.type === 'prompt' && !a.by)?.body ?? pendingMessage(pending[item.session]?.input)
    if (!prompt) continue
    const available = ({ comment }: Question) => !of[comment.id] && (!session?.creator || !comment.who || comment.who === session.creator)
    const match = questions.findLast(q => available(q) && q.text === prompt)
      ?? questions.findLast(q => available(q) && (prompt.startsWith(q.text + '\n\n') || shortenedFrom(prompt, q.text)))
      ?? questions.findLast(q => available(q) && q.comment.edited)
    if (!match) continue
    const skipFirstPrompt = match.text === prompt || shortenedFrom(prompt, match.text)
    of[match.comment.id] = { id: item.session, time: item.time, at: item.at, skipFirstPrompt }
    started.add(item.session)
  }
  return { of, started }
}
