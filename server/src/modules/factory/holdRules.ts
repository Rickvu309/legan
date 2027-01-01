import type { MachinesHandle } from '../machines/index.ts'

export type Times = { resets_at: Date | null; start_at: Date | null }
export type Hold = Times & { id: string; window_name: string | null; freed: string | null }
export type Build = { run: string; model: string | null }
export type World = { holds: readonly Hold[]; queued: readonly Build[]; now: Date }

const isSame = (a: Hold, b: Hold): boolean =>
  a.freed === b.freed && a.start_at?.getTime() === b.start_at?.getTime() && a.resets_at?.getTime() === b.resets_at?.getTime()

export const isDue = ({ freed, start_at }: Pick<Hold, 'freed' | 'start_at'>, now: Date): boolean => !freed && start_at !== null && start_at <= now

export const changesOf = (before: readonly Hold[], after: readonly Hold[]) => ({
  opened: after.filter(hold => !before.some(({ id }) => id === hold.id)),
  changed: after.filter(hold => before.some(one => one.id === hold.id && !isSame(one, hold))),
  ended: before.filter(hold => !after.some(({ id }) => id === hold.id)),
})

const withoutTrial = (holds: readonly Hold[], run: string): Hold[] => holds.map(hold => (hold.freed === run ? { ...hold, freed: null } : hold))

export function createHoldRules(limits: MachinesHandle['limits']) {
  const windowOf = (window: string | null | undefined): string | null => (window && !limits(window, null) ? window : null)
  const counts = (window: string | null, model: string | null): boolean => window === null || model === null || limits(window, model)
  const keeps = (hold: Pick<Hold, 'window_name' | 'freed'>, { run, model }: Build): boolean => hold.freed !== run && counts(hold.window_name, model)

  const keeperOf = <One extends Pick<Hold, 'window_name' | 'freed' | 'start_at'>>(holds: readonly One[], build: Build, now: Date): One | undefined => {
    const keepers = holds.filter(hold => keeps(hold, build))
    return keepers.find(hold => !isDue(hold, now)) ?? keepers[0]
  }

  const freeDue = ({ holds, queued, now }: World): Hold[] => {
    let all = [...holds]
    for (const _ of holds) {
      for (const { id } of all) {
        const hold = all.find(one => one.id === id)
        if (!hold) continue
        const others = all.filter(one => one !== hold && !isDue(one, now))
        const isOpen = (build: Build): boolean => !others.some(one => keeps(one, build))
        const trying = queued.find(({ run }) => run === hold.freed)
        const isStuck = trying !== undefined && !isOpen(trying)
        if (!isStuck && !isDue(hold, now)) continue
        const counted = queued.filter(({ model }) => counts(hold.window_name, model))
        all = counted.length ? all.map(one => (one === hold ? { ...hold, freed: (hold.window_name !== null && counted.find(build => build.model !== null && isOpen(build)) || counted.find(isOpen))?.run ?? null } : one)) : all.filter(one => one !== hold)
      }
    }
    return all
  }

  return {
    windowOf,
    counts,
    keeperOf,
    look: freeDue,
    over: (world: World, run: string): Hold[] => freeDue({ ...world, holds: withoutTrial(world.holds, run) }),
    room: (world: World, run: string): Hold[] => freeDue({ ...world, holds: world.holds.filter(({ freed }) => freed !== run) }),
    goOn: (world: World, id: string): Hold[] => freeDue({ ...world, holds: world.holds.filter(hold => hold.id !== id) }),
    limit(world: World, { run, window, times, newId }: { run: string; window: string | null; times: Times; newId: string | null }): Hold[] {
      const own = world.holds.find(({ window_name }) => window_name === window)
      const isLater = !!own && !own.freed && own.start_at !== null && own.resets_at !== null && times.resets_at !== null && times.resets_at > own.resets_at
      const noted = own?.freed === run ? { ...own, ...times, start_at: null, freed: null } : own && isLater ? { ...own, ...times } : own
      const holds = withoutTrial(world.holds.map(hold => (hold === own ? noted! : hold)), run)
      if (!own && newId) holds.push({ id: newId, window_name: window, ...times, freed: null })
      return freeDue({ ...world, holds: holds.toSorted((a, b) => Number(a.window_name !== null) - Number(b.window_name !== null)) })
    },
  }
}
