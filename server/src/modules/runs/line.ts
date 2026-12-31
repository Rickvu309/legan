export type Job = { id: string; machine: string | null; lender: string | null; counts: boolean; turn: string | null; extra?: boolean }

export type InLine = { machine: string | null; ahead: number }

export function placesTaken(started: readonly Job[]): Map<string, number> {
  const taken = new Map<string, number>()
  for (const { machine, lender, counts } of started) {
    if (counts) for (const at of new Set([machine, lender])) if (at) taken.set(at, (taken.get(at) ?? 0) + 1)
  }
  return taken
}

export function lineUp(queued: readonly Job[], started: readonly Job[], limitOf: (machine: string) => number): Map<string, InLine> {
  const taken = placesTaken(started)
  const waiting = new Map<string, number>()
  const line = new Map<string, InLine>()
  const answering = new Set(started.map(job => job.turn))
  for (const { id, machine, lender, counts, turn, extra } of queued) {
    if (!machine) continue
    if (turn) {
      if (answering.has(turn)) line.set(id, { machine: null, ahead: 0 })
      answering.add(turn)
    }
    if (!counts) continue
    const places = [...new Set([machine, lender])].filter(at => at !== null)
    const full = places.find(at => (taken.get(at) ?? 0) >= limitOf(at) + Number(!!extra))
    if (full) {
      const ahead = waiting.get(full) ?? 0
      line.set(id, { machine: full, ahead })
      waiting.set(full, ahead + 1)
    } else for (const at of places) taken.set(at, (taken.get(at) ?? 0) + 1)
  }
  return line
}

export type Load = { taken: number; waiting: number }

export function loadOf(queued: readonly Job[], started: readonly Job[], limitOf: (machine: string) => number): (machine: string) => Load {
  const line = lineUp(queued, started, limitOf)
  const taken = placesTaken([...started, ...queued.filter(job => !line.has(job.id))])
  const full = [...line.values()]
  return machine => ({ taken: taken.get(machine) ?? 0, waiting: full.filter(at => at.machine === machine).length })
}
