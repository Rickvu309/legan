import { createContext, useContext, useEffect, useMemo } from 'react'

// Standalone context for the design system so atoms (Avatar, LabelChip) never import app state directly.
// Mount <DesignSystemProvider people={...} agent={...} labels={...} theme="light|dark"> once at the app root.
const EMPTY = { people: [], agent: null, labels: [], theme: undefined }
const DesignSystemContext = createContext(EMPTY)

export function DesignSystemProvider({ people = [], agent = null, labels = [], theme, children }) {
  useEffect(() => {
    if (!theme || typeof document === 'undefined') return
    const prev = document.documentElement.getAttribute('data-theme')
    if (theme === 'dark') document.documentElement.setAttribute('data-theme', 'dark')
    else document.documentElement.removeAttribute('data-theme')
    return () => {
      if (prev) document.documentElement.setAttribute('data-theme', prev)
      else document.documentElement.removeAttribute('data-theme')
    }
  }, [theme])

  const value = useMemo(() => ({ people, agent, labels, theme }), [people, agent, labels, theme])
  return <DesignSystemContext.Provider value={value}>{children}</DesignSystemContext.Provider>
}

export const useDesignSystem = () => useContext(DesignSystemContext)
