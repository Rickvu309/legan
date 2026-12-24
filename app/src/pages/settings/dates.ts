import { useMemo } from 'react'
import { useTime } from '../../lib/presentation.ts'

const dateFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const timeFmt = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })
const fullFmt = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })

type Iso = string | null | undefined

const day = (iso: Iso) => iso ? dateFmt.format(new Date(iso)) : ''
const clock = (iso: Iso) => iso ? timeFmt.format(new Date(iso)) : ''
const fullDate = (iso: Iso) => iso ? fullFmt.format(new Date(iso)) : ''

export function useDates() {
  const time = useTime()
  return useMemo(() => ({
    day,
    clock: (iso: Iso) => time(clock(iso)),
    when: (iso: Iso) => iso ? `${day(iso)}, ${time(clock(iso))}` : '',
    full: (iso: Iso) => time(fullDate(iso)),
  }), [time])
}
