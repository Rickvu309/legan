import type { WillUse } from './workTarget.ts'
import './AccountLine.css'

type AccountLineProps = { uses: WillUse | null; className?: string }

export const usesText = ({ label }: WillUse): string => `Uses ${label}`

export const usesHeader = (uses: WillUse | null): { header: string }[] => (uses ? [{ header: usesText(uses) }] : [])

export function AccountLine({ uses, className = '' }: AccountLineProps) {
  if (!uses?.several) return null
  return <p className={`as-uses ${className}`.trim()}>{usesText(uses)}</p>
}
