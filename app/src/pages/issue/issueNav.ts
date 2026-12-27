import { getRoute, match, navigate, onRoute } from '../../lib/router.ts'
import { getState } from '../../lib/store.ts'

type Crumb = { label: string; icon?: string; to?: string }

type FromList = { ids: string[]; to: string; crumbs: Crumb[] }

let from: FromList | null = null
let visiting: { id: string; workspace: string } | null = null

onRoute(() => {
  if (!visiting) return
  const { path, raw } = getRoute()
  const id = match('/issue/:id', path)?.['id']
  if (visiting.workspace !== getState().session.workspace) visiting = null
  else if (id && listOf(id)) visiting.id = id
  else if (raw !== from?.to) visiting = null
})

export function takeReturnedIssue(): string | null {
  if (!visiting || getRoute().raw !== from?.to) return null
  const { id, workspace } = visiting
  visiting = null
  return getState().session.workspace === workspace ? id : null
}

export function openFromList(id: string, list: FromList): void {
  from = list
  visiting = { id, workspace: getState().session.workspace }
  navigate('/issue/' + id)
}

export const listOf = (id: string): FromList | null => from?.ids.includes(id) ? from : null
