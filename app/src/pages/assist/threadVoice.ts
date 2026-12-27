export type Reason = { key: string; text: string }
type Now = { run: string; live: boolean; line: string; end: string; reasons: readonly Reason[]; answered: boolean }

export const END_HEARD_MS = 3000

export const reasonsIn = (activities: readonly { id: string; about?: 'result' | undefined; body?: string | undefined }[]): Reason[] =>
  activities.flatMap(({ id, about, body }) => (about && body ? [{ key: `${id}\n${body}`, text: body.split('\n').map(line => line.replace(/^- /, '')).join(' ') }] : []))

export function threadVoice({ live, line, reasons, answered }: Pick<Now, 'live' | 'line' | 'reasons' | 'answered'>, say: (text: string) => void, told: Set<string> = new Set()) {
  const there = new Set(reasons.map(reason => reason.key))
  let watching = live
  let current = answered
  let wanted = line
  let said: string | null = line
  let waiting: string[] = []
  let keeps = false
  let hold: ReturnType<typeof setTimeout> | undefined

  const catchUp = () => {
    const changed = wanted !== said
    const words = [changed ? wanted : '', ...waiting].filter(Boolean)
    if (words.length) keeps = waiting.length > 0
    if (words.length || (changed && !keeps)) say(words.join(' '))
    said = wanted
    waiting = []
  }

  return {
    next(now: Now) {
      const ended = watching && !now.live && !told.has(now.run)
      const starts = now.live && !watching
      watching = now.live
      wanted = now.line
      for (const { key, text } of now.reasons) {
        if (there.has(key)) continue
        there.add(key)
        if (!current || told.has(key)) continue
        told.add(key)
        waiting.push(text)
      }
      current ||= now.answered
      if (now.live) {
        told.delete(now.run)
        clearTimeout(hold)
        hold = undefined
      }
      if (starts) {
        said = null
        keeps = false
      }
      if (ended) {
        told.add(now.run)
        say([now.end, wanted, ...waiting].filter(Boolean).join(' '))
        said = wanted
        keeps = waiting.length > 0
        waiting = []
        hold = setTimeout(() => {
          hold = undefined
          catchUp()
        }, END_HEARD_MS)
      } else if (hold === undefined) catchUp()
    },
    stop() {
      clearTimeout(hold)
      hold = undefined
    },
  }
}
