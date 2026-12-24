import { createContext, use } from 'react'
import { Button } from '../../../design-system/index.ts'
import { FilePath, shortPath } from './changes/parts.tsx'
import { visibleText } from './changes/parse.ts'

export const ShowFile = createContext<(path: string) => void>(() => {})

export function PathLink({ path }: { path: string }) {
  const show = use(ShowFile)
  return <Button kind="ghost" size="sm" className="fac-rv-path" title={visibleText(shortPath(path))} onClick={() => show(path)}><FilePath path={path} /></Button>
}
