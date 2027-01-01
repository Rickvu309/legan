import type { MachineId } from '../../platform/index.ts'

const KEPT_MS = 60_000
const MOST_PROCESSES = 4

export type Sender = { process: string; number: number }
type Seen = { newest: number; open: Set<AbortController>; forget?: NodeJS.Timeout }
export type PollTurn = { replaced: AbortSignal; end(): void }

export function createNewestPoll(keptMs = KEPT_MS) {
  const computers = new Map<MachineId, Map<string, Seen>>()

  const forget = (machineId: MachineId, process: string, seen: Seen) => {
    const processes = computers.get(machineId)
    if (processes?.get(process) !== seen) return
    processes.delete(process)
    if (!processes.size) computers.delete(machineId)
  }

  return {
    size: () => [...computers.values()].reduce((sum, processes) => sum + processes.size, 0),
    begin(machineId: MachineId, sender: Sender | undefined): PollTurn | null {
      const turn = new AbortController()
      if (!sender) return { replaced: turn.signal, end() {} }
      const { process, number } = sender
      const processes = computers.get(machineId) ?? new Map<string, Seen>()
      const seen: Seen = processes.get(process) ?? { newest: number, open: new Set() }
      if (number < seen.newest) return null
      computers.set(machineId, processes.set(process, seen))
      clearTimeout(seen.forget)
      for (const older of seen.open) older.abort()
      seen.open.clear()
      seen.open.add(turn)
      seen.newest = number
      for (const [other, its] of processes) {
        if (processes.size <= MOST_PROCESSES) break
        if (its === seen) continue
        clearTimeout(its.forget)
        processes.delete(other)
      }
      return {
        replaced: turn.signal,
        end() {
          if (!seen.open.delete(turn) || seen.open.size) return
          seen.forget = setTimeout(() => forget(machineId, process, seen), keptMs).unref()
        },
      }
    },
  }
}
