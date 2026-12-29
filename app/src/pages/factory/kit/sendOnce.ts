import { newRequestId } from '../../../lib/remote/index.ts'

export type SendOnce = <T>(what: unknown, call: (requestId: string) => Promise<T>) => Promise<T>

export function createSendOnce(newId: () => string): SendOnce {
  const unanswered = new Map<string, string>()
  return async (what, call) => {
    const words = JSON.stringify(what)
    const requestId = unanswered.get(words) ?? newId()
    unanswered.set(words, requestId)
    const answer = await call(requestId)
    unanswered.delete(words)
    return answer
  }
}

export const sendOnce = createSendOnce(() => newRequestId())
