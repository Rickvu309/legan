import { createContext, useContext } from 'react'

export interface BuildInfo {
  file: string
  hasPublicFile: (path: string) => boolean
  readPublicFile: (path: string) => Uint8Array | null
  warn: (message: string) => void
}

export const BuildContext = createContext<BuildInfo>({ file: '', hasPublicFile: () => false, readPublicFile: () => null, warn: () => {} })

export const useBuild = () => useContext(BuildContext)
