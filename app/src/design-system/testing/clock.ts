const RealDate = Date
export const STORY_NOW = '2026-12-18T10:30:00+07:00'
export const realClock = (): boolean => globalThis.Date === RealDate

export function pinClock(at: string | number | Date): () => void {
  const offset = new RealDate(at).getTime() - RealDate.now()
  if (Number.isNaN(offset)) throw new Error('pinClock needs a date it can read, not ' + at)
  const now = () => RealDate.now() + offset
  const Pinned: DateConstructor = new Proxy(RealDate, {
    construct: (target, args, newTarget): object => Reflect.construct(target, args.length ? args : [now()], newTarget === Pinned ? target : newTarget),
    apply: () => new RealDate(now()).toString(),
    get: (target, key) => (key === 'now' ? now : Reflect.get(target, key)),
  })
  globalThis.Date = Pinned
  return () => { globalThis.Date = RealDate }
}

export const atClock = (at: string | number | Date) => (): (() => void) => pinClock(at)
