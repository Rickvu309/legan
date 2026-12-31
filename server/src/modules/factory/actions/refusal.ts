import { HttpError } from '../../../platform/index.ts'
import type { Builder } from '../actor.ts'

export type Refusal = { ok: false; status: number; reason: string; text: string }
export type Answer<T extends object> = ({ ok: true } & T) | Refusal

export async function answering<By extends Builder, T extends object>(by: By, act: (by: By) => Promise<T>): Promise<Answer<T>> {
  const theirs = new Set<unknown>()
  const own = <Asked extends unknown[]>(ask: (...asked: Asked) => Promise<void>) => async (...asked: Asked): Promise<void> => {
    try {
      await ask(...asked)
    } catch (error) {
      theirs.add(error)
      throw error
    }
  }
  const { still, mayBuild, done } = by
  try {
    return { ok: true, ...await act({ ...by, ...(still && { still: own(still) }), ...(mayBuild && { mayBuild: own(mayBuild) }), ...(done && { done: own(done) }) }) }
  } catch (error) {
    if (!(error instanceof HttpError) || theirs.has(error)) throw error
    return { ok: false, status: error.status, reason: error.code, text: error.message }
  }
}

export function given<T extends object>(answer: Answer<T>): T {
  if ('reason' in answer) throw new HttpError(answer.status, answer.reason, answer.text)
  return answer
}
