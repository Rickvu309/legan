const KEY = 'legan.drafts.sent'
const MOST = 50

const read = (): string[] => {
  const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
  return Array.isArray(list) ? list.filter(id => typeof id === 'string') : []
}

const write = (change: (list: string[]) => string[]): void => {
  try {
    const list = read()
    const next = change(list)
    if (next !== list) localStorage.setItem(KEY, JSON.stringify(next.slice(-MOST)))
  } catch {}
}

export const markSent = (requestId: string): void => write(list => (list.includes(requestId) ? list : [...list, requestId]))

export const unmarkSent = (requestId: string): void => write(list => (list.includes(requestId) ? list.filter(id => id !== requestId) : list))

export function sentAgain(requestId: string): boolean {
  try {
    return read().includes(requestId)
  } catch {
    return false
  }
}
