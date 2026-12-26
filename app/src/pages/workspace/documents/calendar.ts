const DAY = 864e5
const SHORT_DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const LONG_DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
const CLOCK = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })
type When = number | Date
const midnight = (at: When) => new Date(at).setHours(0, 0, 0, 0)

export const dayText = (at: When, now: When = Date.now()) => (new Date(at).getFullYear() === new Date(now).getFullYear() ? SHORT_DAY : LONG_DAY).format(at)
export const longDayText = (at: When) => LONG_DAY.format(at)
export const timeText = (at: When) => CLOCK.format(at)

export const calendarDays = (at: When, now: When) => Math.round((midnight(now) - midnight(at)) / DAY)

export function dayGroup(at: When, now: When) {
  if (calendarDays(at, now) <= 0) return 'Today'
  const then = new Date(at), today = new Date(now)
  return then.getFullYear() === today.getFullYear() && then.getMonth() === today.getMonth() ? 'This month' : 'Earlier'
}

export function whenText(at: When, now: When) {
  const days = calendarDays(at, now)
  return days <= 0 ? 'Today, ' + timeText(at) : days === 1 ? 'Yesterday, ' + timeText(at) : dayText(at, now)
}
