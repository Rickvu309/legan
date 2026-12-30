export const ROUTER = '/router'
export const MODELS = '/router/models'
export const computerPath = (id: string): string => `/router/computer/${encodeURIComponent(id)}`
export const HUB_SETUP = '/router/hub'
export const hubPath = (id: string, query: { open?: string; show?: string } = {}): string => {
  const asked = new URLSearchParams(query).toString()
  return `/router/hub/${encodeURIComponent(id)}${asked && `?${asked}`}`
}
export const hubDetailsPath = (id: string, part?: string): string => `${hubPath(id)}/details${part ? `?part=${encodeURIComponent(part)}` : ''}`
export const usedHubPath = (id: string): string => `/router/used-hub/${encodeURIComponent(id)}`
export const movedTo = ({ id }: { id?: string }): string => id ? computerPath(id) : ROUTER
