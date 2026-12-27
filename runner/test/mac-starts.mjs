import { readFileSync } from 'node:fs'

const TICK_MS = 10
const LATE_MS = 500

export const bootedAt = () => Date.now() - parseFloat(readFileSync('/proc/uptime', 'utf8')) * 1000 + LATE_MS

export function macStart(booted, pid) {
  let stat
  try {
    stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
  } catch {
    return ''
  }
  const ticks = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19])
  const [day, date, month, year, time] = new Date(booted + ticks * TICK_MS).toUTCString().replace(',', '').split(' ')
  return `${day} ${month} ${date} ${time} ${year}`
}

export const withMacStarts = (booted, list) => list.replace(/^(\s*(\d+)\s+\d+\s+\d+\s+\d+\s+\S+\s+)\S+\s+\S+\s+\S+\s+\S+\s+\S+(.*\n?)/gm, (_, before, pid, after) => {
  const start = macStart(booted, pid)
  return start && `${before}${start}${after}`
})
