export const ROUTER = '/router'
export const MODELS = '/router/models'
export const computerPath = (id: string): string => `/router/computer/${encodeURIComponent(id)}`
export const HUB_SETUP = '/router/hub'
export const hubSetupPath = (id: string): string => `${HUB_SETUP}?computer=${encodeURIComponent(id)}`
export const hubPath = (id: string): string => `/router/hub/${encodeURIComponent(id)}`
export const usedHubPath = (id: string): string => `/router/used-hub/${encodeURIComponent(id)}`
export const movedTo = ({ id }: { id?: string }): string => id ? computerPath(id) : ROUTER
