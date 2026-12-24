import type { AccountId } from '../../platform/index.ts'
import { safeTitle, short } from './words.ts'

export type Need = { id: string; reason: 'waiting' | 'finished' | 'failed' | 'due' | 'working'; title: string; key: string | null; step: string }

export type NeedsReader = { list(accountId: AccountId): Promise<Need[]>; zone(accountId: AccountId): Promise<string | null> }

const GROUPS: ReadonlyArray<{ heading: string; reasons: ReadonlyArray<Need['reason']> }> = [
  { heading: 'Needs you', reasons: ['waiting', 'failed', 'due'] },
  { heading: 'Working', reasons: ['working'] },
  { heading: 'Done lately', reasons: ['finished'] },
]
const MOST_SHOWN = 8

export function nowLines(needs: readonly Need[]): Array<{ heading: string; lines: string[] }> {
  return GROUPS.flatMap(({ heading, reasons }) => {
    const lines = needs.filter(need => reasons.includes(need.reason)).map(need => {
      const step = short(safeTitle(need.step), 80)
      return `${need.key ? `${need.key} ` : ''}${safeTitle(need.title)}${step ? `: ${step}` : ''}`
    })
    return lines.length ? [{ heading, lines }] : []
  })
}

export function nowText(needs: readonly Need[] | null): string {
  if (!needs) return 'I can’t read your work right now. Open Legan to see it.'
  const groups = nowLines(needs)
  if (!groups.length) return 'Nothing is working, and nothing waits for you.'
  return groups.map(({ heading, lines }) => [heading, ...lines.slice(0, MOST_SHOWN).map(line => `• ${line}`), ...(lines.length > MOST_SHOWN ? [`and ${lines.length - MOST_SHOWN} more`] : [])].join('\n')).join('\n\n')
}
