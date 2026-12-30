import limits from './volume.json' with { type: 'json' }

const REPEAT_MS = limits.serverRepeatHours * 60 * 60 * 1000

type Reading = { warnedPercent: number; warnedAt: number }

export function volumeReading(usedPercent: number, now: number, previous?: Reading) {
  if (usedPercent < limits.warnPercent) return { warn: false, reading: undefined }
  const urgent = usedPercent >= limits.urgentPercent && (previous?.warnedPercent ?? 0) < limits.urgentPercent
  if (previous && !urgent && now - previous.warnedAt < REPEAT_MS) return { warn: false, reading: previous }
  return { warn: true, reading: { warnedPercent: usedPercent, warnedAt: now } }
}
