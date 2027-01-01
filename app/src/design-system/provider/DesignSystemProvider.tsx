import { createContext, useContext, useLayoutEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react'
import { paintStatusBar } from './statusBar.ts'

export type ResolvedTheme = 'light' | 'dark'
export type ThemePreference = ResolvedTheme | 'system'

export interface DesignSystemPerson {
  id: string
  name?: string
  initials?: string
  color?: string
  title?: string
  email?: string
  handle?: string
}

export interface DesignSystemLabel {
  id: string
  name: string
  color?: string
}

export type RouteHref = (to: string) => string

export interface DesignSystemValue {
  people: DesignSystemPerson[]
  agent: DesignSystemPerson | null
  labels: DesignSystemLabel[]
  theme: ResolvedTheme | undefined
  routeHref: RouteHref
}

export interface DesignSystemProviderProps {
  people?: DesignSystemPerson[]
  agent?: DesignSystemPerson | null
  labels?: DesignSystemLabel[]
  theme?: ThemePreference
  routeHref?: RouteHref
  children?: ReactNode
}

const EMPTY: DesignSystemValue = { people: [], agent: null, labels: [], theme: undefined, routeHref: to => '#' + to }
const DesignSystemContext = createContext(EMPTY)
const media = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-color-scheme: dark)') : undefined
const systemTheme = (): ResolvedTheme => media?.matches ? 'dark' : 'light'
const light = (): ResolvedTheme => 'light'
const noop = () => () => {}
function subscribe(listener: () => void) {
  media?.addEventListener('change', listener)
  return () => media?.removeEventListener('change', listener)
}

const mounted = new Map<symbol, ResolvedTheme>()
let originalTheme: string | undefined
function syncTheme() {
  const next = [...mounted.values()].at(-1) ?? originalTheme
  if (next) document.documentElement.dataset['theme'] = next
  else delete document.documentElement.dataset['theme']
  paintStatusBar()
}

export function DesignSystemProvider({ people, agent, labels, theme, routeHref, children }: DesignSystemProviderProps) {
  const parent = useContext(DesignSystemContext)
  const preference = theme ?? parent.theme ?? 'system'
  const system = useSyncExternalStore(preference === 'system' ? subscribe : noop, systemTheme, light)
  const resolved = preference === 'system' ? system : preference
  const ownsTheme = !parent.theme || theme != null

  useLayoutEffect(() => {
    if (!ownsTheme) return
    const key = Symbol()
    if (!mounted.size) originalTheme = document.documentElement.dataset['theme']
    mounted.set(key, resolved)
    syncTheme()
    return () => { mounted.delete(key); syncTheme() }
  }, [ownsTheme, resolved])

  const value = useMemo((): DesignSystemValue => ({
    people: people ?? parent.people, agent: agent === undefined ? parent.agent : agent,
    labels: labels ?? parent.labels, theme: resolved, routeHref: routeHref ?? parent.routeHref,
  }), [people, agent, labels, resolved, routeHref, parent])
  return <DesignSystemContext.Provider value={value}>{children}</DesignSystemContext.Provider>
}

export const useDesignSystem = (): DesignSystemValue => useContext(DesignSystemContext)
