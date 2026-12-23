import type { MouseEvent } from 'react'
import type { Doc } from '../../../../../shared/index.ts'

export type DocumentHome = {
  list: string
  path: (id: string) => string
  place: Pick<Doc, 'project' | 'team' | 'draft' | 'parent'> & { visibility: string }
}

export const documentPath = (home: DocumentHome | undefined, id: string): string => home ? home.path(id) : '/document/' + id

export function pathInHome(home: DocumentHome | undefined, to: string): string {
  const [, id, rest = ''] = /^\/document\/([^/?]+)(\?.*)?$/.exec(to) ?? []
  return home && id ? home.path(id) + rest : to
}

export const openLink = (path: string, open: ((path: string) => void) | null | undefined) => (e: MouseEvent) => {
  if (!open || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  e.preventDefault()
  open(path)
}
