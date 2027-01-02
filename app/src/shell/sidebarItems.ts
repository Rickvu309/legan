import workspace from './workspaceItems.json' with { type: 'json' }
import { hiddenPath, officeOpen } from '../lib/available.ts'
import { homeHere } from '../lib/places/places.ts'
import type { AppState } from '../lib/store.ts'
import type { FeatureSettings } from '../../../shared/index.ts'

type Switches = Partial<Record<string, { enabled?: boolean }>>

type SidebarItem = { key: string; label: string; icon: string; to: string; tip: string; keys?: string }

export let SIDEBAR_ITEMS: SidebarItem[]

export function setFeaturePages(pages: SidebarItem[]): void {
  SIDEBAR_ITEMS = [...workspace, ...pages.map(page => ({ ...page, key: 'feature:' + page.key }))]
}

export const HOME_VIEWS: Record<string, string> = {
  'My issues': '/issues', 'Team issues': '/team/:team/issues', Home: '/workspace', Inbox: '/inbox', Work: '/work', Reviews: '/reviews',
}

export function homePath(state: Pick<AppState, 'settings' | 'teams' | 'officeClosed'>): string {
  const home = homeHere()
  if (home) return home
  if (!officeOpen(state)) return '/factory'
  const chosen = HOME_VIEWS[state.settings.preferences.home]
  const path = chosen && !hiddenPath(chosen) ? chosen : '/issues'
  if (!path.includes(':team')) return path
  const team = state.teams.find(t => t.joined && !t.archived)
  return team ? path.replace(':team', team.id) : '/issues'
}

export const sidebarItems = (features: FeatureSettings | null | undefined): SidebarItem[] => SIDEBAR_ITEMS.filter(item => (features as Switches | null | undefined)?.[item.key]?.enabled !== false && !hiddenPath(item.to))
