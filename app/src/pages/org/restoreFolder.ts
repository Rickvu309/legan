import type { SidebarFolder } from '../../../../shared/index.ts'
import { removals } from '../../lib/restore/index.ts'

export const rememberFolder = removals<SidebarFolder>(item => item.id, (folder, current) => {
  const used = new Set(current.flatMap(row => row.items))
  return { ...folder, items: folder.items.filter(item => !used.has(item)) }
})
