const DAY = 864e5
const SHORT_DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const LONG_DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
const CLOCK = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })
const midnight = at => new Date(at).setHours(0, 0, 0, 0)

export const dayText = at => SHORT_DAY.format(at)
export const longDayText = at => LONG_DAY.format(at)
export const timeText = at => CLOCK.format(at)

export const calendarDays = (at, now) => Math.round((midnight(now) - midnight(at)) / DAY)

export function dayGroup(at, now) {
  if (calendarDays(at, now) <= 0) return 'Today'
  const then = new Date(at), today = new Date(now)
  return then.getFullYear() === today.getFullYear() && then.getMonth() === today.getMonth() ? 'This month' : 'Earlier'
}

export function whenText(at, now) {
  const days = calendarDays(at, now)
  return days <= 0 ? 'Today, ' + timeText(at) : days === 1 ? 'Yesterday, ' + timeText(at) : dayText(at)
}
