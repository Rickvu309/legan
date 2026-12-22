import { createContext, useContext } from 'react'

export interface BuildInfo {
  file: string
  hasPublicFile: (path: string) => boolean
  warn: (message: string) => void
}

export const BuildContext = createContext<BuildInfo>({ file: '', hasPublicFile: () => false, warn: () => {} })

export const useBuild = () => useContext(BuildContext)
