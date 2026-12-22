import type { AppState } from '../../lib/store.ts'

const empty = () => ({
  invites: [], accessRequests: {}, orgViews: [], automations: [], automationRuns: {}, teamActivity: {}, sidebar: { hidden: [], folders: [] },
})

export const data = () => ({ ...empty(), orgPeople: {} })

export const fresh = (state: AppState) => ({ ...empty(), teams: state.teams.map(t => ({ ...t, access: t.access || 'open' })) })
