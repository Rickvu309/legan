import { useMemo } from 'react'
import { useTime } from '../../lib/presentation.ts'

const dateFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const otherYearFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
const timeFmt = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })
const fullFmt = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })

type Iso = string | null | undefined

export function dayText(iso: Iso, now = new Date()): string {
  if (!iso) return ''
  const at = new Date(iso)
  return (at.getFullYear() === now.getFullYear() ? dateFmt : otherYearFmt).format(at)
}
const clock = (iso: Iso) => iso ? timeFmt.format(new Date(iso)) : ''
const fullDate = (iso: Iso) => iso ? fullFmt.format(new Date(iso)) : ''

export function useDates() {
  const time = useTime()
  return useMemo(() => ({
    day: (iso: Iso) => dayText(iso),
    clock: (iso: Iso) => time(clock(iso)),
    when: (iso: Iso) => iso ? `${dayText(iso)}, ${time(clock(iso))}` : '',
    full: (iso: Iso) => time(fullDate(iso)),
  }), [time])
}
