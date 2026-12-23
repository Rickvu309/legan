import { TODAY } from '../../../data/seed.ts'
import { available } from '../../../lib/available.ts'
import { recentText as recentAt, whenText as whenAt } from '../../../lib/when.ts'

const MachineDate = Date
const started = MachineDate.now()
const DEMO_START = new MachineDate(`${TODAY}T17:30:00`).getTime()

const inDemo = (): boolean => available('demoCalendar') && globalThis.Date === MachineDate

export const nowMs = (): number => inDemo() ? DEMO_START + Date.now() - started : Date.now()

export const now = (): Date => new Date(nowMs())

export const nowISO = (): string => now().toISOString()

export const whenText: typeof whenAt = (value, options = {}) => whenAt(value, { now: now(), ...options })

export const recentText = (value: string | null | undefined): string | null => recentAt(value, now())
