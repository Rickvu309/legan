import { useState } from 'react'
import { findsIn } from '../../design-system/index.ts'
import { factoryOn } from '../../lib/available.ts'
import { navigate, useRoute } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { useListed } from './agentConnections.ts'
import { CONNECTED, entryAt, shownGroups, type NavGroup } from './entries.ts'
import { searchHits } from './search.ts'

export function useFoundEntries() {
  const builds = useStore(factoryOn)
  const workspace = useStore(s => s.workspace)
  const officeClosed = useStore(s => s.officeClosed)
  const { path } = useRoute()
  const agentsListed = useListed(path, entryAt(path) === CONNECTED)
  const [query, setQuery] = useState('')
  const words = query.trim().toLowerCase()
  const shown = shownGroups({ workspace, agentsListed, ...(officeClosed !== undefined && { officeClosed }) })
  const groups: NavGroup[] = !words ? shown : shown
    .map(group => ({ ...group, items: group.items.flatMap(item => {
      const hits = searchHits(item, findsIn(words), builds, { officeClosed: officeClosed === true })
      return hits ? [{ ...item, hits }] : []
    }) }))
    .filter(group => group.items.length)
  const openFirst = () => {
    const first = groups[0]?.items[0]
    if (first) navigate(first.to)
    return !!first
  }
  return { query, setQuery, searching: !!words, groups, openFirst }
}
