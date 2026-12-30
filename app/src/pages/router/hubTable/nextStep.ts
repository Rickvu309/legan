import type { Top } from './needs.ts'
import type { Pane } from './panes.ts'
import { nextOf, type HubTable } from './tableFacts.ts'

export type Next = { does: 'top' | 'ready' | 'use' | 'see' | 'add_account'; machine: string | null }

export type NextAsk = { top: Top | null; on: boolean; ready: boolean; table: HubTable }

export function nextStep({ top, on, ready, table }: NextAsk): Next | null {
  if (top?.main) return { does: 'top', machine: top.does === 'see' ? table.id : null }
  if (!on) return null
  const next = nextOf(table.computers)
  if (next) return { does: 'use', machine: next.id }
  const stuck = table.computers.find(computer => computer.stuck)
  if (stuck) return { does: 'see', machine: stuck.id }
  if (!table.accounts.some(({ usable, unsure }) => usable || unsure)) return { does: 'add_account', machine: null }
  return ready ? { does: 'ready', machine: null } : null
}

export const isInPane = (next: Next | null, pane: Pane | null, hub: string): boolean =>
  !!next?.machine && !!pane && pane.is !== 'account' && (pane.id ?? hub) === next.machine
