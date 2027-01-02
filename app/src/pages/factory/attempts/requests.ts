export type Requests = {
  send<T>(subject: string, call: (requestId: string) => Promise<T>): Promise<T | null>
}

export function createRequests(newId: () => string): Requests {
  const ids = new Map<string, string>()
  const sending = new Set<string>()
  return {
    async send(subject, call) {
      if (sending.has(subject)) return null
      sending.add(subject)
      const requestId = ids.get(subject) ?? newId()
      ids.set(subject, requestId)
      try {
        const response = await call(requestId)
        if (subject.startsWith('move:')) ids.delete(subject)
        return response
      } finally {
        sending.delete(subject)
      }
    },
  }
}
