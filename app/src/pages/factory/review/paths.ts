export const reviewPath = (key: string, attempt?: number, ask?: 'changes' | 'github'): string => {
  const query = new URLSearchParams()
  if (attempt !== undefined) query.set('attempt', String(attempt))
  if (ask) query.set('ask', ask)
  const text = query.toString()
  return `/work-order/${encodeURIComponent(key)}/review${text ? `?${text}` : ''}`
}

export const orderPath = (key: string): string => `/work-order/${encodeURIComponent(key)}`
