import { createContext, useContext, useLayoutEffect, useMemo, useSyncExternalStore } from 'react'

const EMPTY = { people: [], agent: null, labels: [], theme: undefined, routeHref: to => '#' + to }
const DesignSystemContext = createContext(EMPTY)
const media = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)')
const systemTheme = () => media?.matches ? 'dark' : 'light'
const light = () => 'light'
const noop = () => () => {}
function subscribe(listener) {
  media?.addEventListener('change', listener)
  return () => media?.removeEventListener('change', listener)
}

const mounted = new Map()
let originalTheme
function syncTheme() {
  const next = [...mounted.values()].at(-1) ?? originalTheme
  if (next) document.documentElement.dataset.theme = next
  else delete document.documentElement.dataset.theme
}

export function DesignSystemProvider({ people, agent, labels, theme, routeHref, children }) {
  const parent = useContext(DesignSystemContext)
  const preference = theme ?? parent.theme ?? 'system'
  const system = useSyncExternalStore(preference === 'system' ? subscribe : noop, systemTheme, light)
  const resolved = preference === 'system' ? system : preference
  const ownsTheme = !parent.theme || theme != null

  useLayoutEffect(() => {
    if (!ownsTheme) return
    const key = Symbol()
    if (!mounted.size) originalTheme = document.documentElement.dataset.theme
    mounted.set(key, resolved)
    syncTheme()
    return () => { mounted.delete(key); syncTheme() }
  }, [ownsTheme, resolved])

  const value = useMemo(() => ({
    people: people ?? parent.people, agent: agent === undefined ? parent.agent : agent,
    labels: labels ?? parent.labels, theme: resolved, routeHref: routeHref ?? parent.routeHref,
  }), [people, agent, labels, resolved, routeHref, parent])
  return <DesignSystemContext.Provider value={value}>{children}</DesignSystemContext.Provider>
}

export const useDesignSystem = () => useContext(DesignSystemContext)
