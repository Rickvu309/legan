export type HubQuery = { open?: string; part?: string; show?: string; choose?: string }

export const ROUTER = '/router'
export const ALL_JOBS = '/router?to=jobs'
export const MODELS = '/router/models'
export const computerPath = (id: string): string => `/router/computer/${encodeURIComponent(id)}`
export const HUB_SETUP = '/router/hub'
export const hubPath = (id: string, query: HubQuery = {}): string => {
  const asked = new URLSearchParams(query).toString()
  return `/router/hub/${encodeURIComponent(id)}${asked && `?${asked}`}`
}
export const detailsMovedTo = (id: string, part?: string): string =>
  hubPath(id, part === 'tokens' ? { show: 'counts' } : part === 'teammates' ? { open: 'hub', part } : {})
export const usedHubPath = (id: string): string => `/router/used-hub/${encodeURIComponent(id)}`
export const movedTo = ({ id }: { id?: string }): string => id ? computerPath(id) : ROUTER
