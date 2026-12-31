export type Job = { id: string; machine: string | null; lender: string | null; counts: boolean; turn: string | null; extra?: boolean; anyOf?: AnyOf }

export type AnyOf = { first: string | null; all: readonly string[] }

export type InLine = { machine: string | null; ahead: number; any?: true }

export function placesTaken(started: readonly Job[]): Map<string, number> {
  const taken = new Map<string, number>()
  for (const { machine, lender, counts } of started) {
    if (counts) for (const at of new Set([machine, lender])) if (at) taken.set(at, (taken.get(at) ?? 0) + 1)
  }
  return taken
}

export type Line = { waits: Map<string, InLine>; goes: Map<string, string> }

export function lineUp(queued: readonly Job[], started: readonly Job[], limitOf: (machine: string) => number): Line {
  const taken = placesTaken(started)
  const waiting: (readonly string[])[] = []
  const line = new Map<string, InLine>()
  const goes = new Map<string, string>()
  const freeAt = (at: string): number => limitOf(at) - (taken.get(at) ?? 0)
  const wait = (id: string, at: readonly string[], told: Omit<InLine, 'ahead'>) => {
    line.set(id, { ...told, ahead: waiting.filter(others => others.some(other => at.includes(other))).length })
    waiting.push(at)
  }
  const roomiest = ({ first, all }: AnyOf): string | null =>
    first !== null && freeAt(first) > 0 ? first : all.reduce<string | null>((best, at) => (freeAt(at) > (best === null ? 0 : freeAt(best)) ? at : best), null)
  const answering = new Set(started.map(job => job.turn))
  for (const { id, machine, lender, counts, turn, extra, anyOf } of queued) {
    if (!machine) continue
    if (turn) {
      if (answering.has(turn)) line.set(id, { machine: null, ahead: 0 })
      answering.add(turn)
    }
    if (!counts) continue
    if (anyOf) {
      const at = roomiest(anyOf)
      if (at === null) wait(id, anyOf.all, { machine: null, any: true })
      else {
        goes.set(id, at)
        taken.set(at, (taken.get(at) ?? 0) + 1)
      }
      continue
    }
    const places = [...new Set([machine, lender])].filter(at => at !== null)
    const full = places.find(at => freeAt(at) + Number(!!extra) <= 0)
    if (full) wait(id, [full], { machine: full })
    else for (const at of places) taken.set(at, (taken.get(at) ?? 0) + 1)
  }
  return { waits: line, goes }
}

export type Load = { taken: number; waiting: number }

export function loadOf(queued: readonly Job[], started: readonly Job[], limitOf: (machine: string) => number): (machine: string) => Load {
  const { waits: line, goes } = lineUp(queued, started, limitOf)
  const taken = placesTaken([...started, ...queued.filter(job => !line.has(job.id)).map(job => ({ ...job, machine: goes.get(job.id) ?? job.machine }))])
  const full = [...line.values()]
  return machine => ({ taken: taken.get(machine) ?? 0, waiting: full.filter(at => at.machine === machine).length })
}
