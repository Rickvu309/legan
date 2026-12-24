export type Asked<A> = { asking: string; answered: string; answer: A | null; failed: boolean }

export type Asks<K, A> = {
  subscribe(tell: () => void): () => void
  read(about: K): Asked<A>
  open(about: K): () => void
  ask(about: K, key: string): void
  retry(about: K): void
}

const NEVER: Asked<never> = { asking: '', answered: '', answer: null, failed: false }

export function createAsks<K, A>(send: (about: K) => Promise<A>): Asks<K, A> {
  const all = new Map<K, Asked<A>>()
  const readers = new Map<K, number>()
  const watchers = new Set<() => void>()
  const read = (about: K) => all.get(about) ?? NEVER
  const set = (about: K, asked: Asked<A>) => {
    all.set(about, asked)
    for (const tell of watchers) tell()
  }

  const start = (about: K, key: string) => {
    const mine: Asked<A> = { ...read(about), asking: key }
    set(about, mine)
    const settle = (next: Partial<Asked<A>>) => {
      if (all.get(about) === mine) set(about, { ...mine, ...next, answered: key })
    }
    send(about).then(answer => settle({ answer, failed: false }), () => settle({ failed: true }))
  }

  return {
    subscribe(tell) {
      watchers.add(tell)
      return () => { watchers.delete(tell) }
    },
    read,
    open(about) {
      readers.set(about, (readers.get(about) ?? 0) + 1)
      return () => {
        const left = (readers.get(about) ?? 1) - 1
        if (left > 0) return void readers.set(about, left)
        readers.delete(about)
        all.delete(about)
      }
    },
    ask(about, key) {
      if (read(about).asking !== key) start(about, key)
    },
    retry(about) {
      const { asking } = read(about)
      if (asking) start(about, asking)
    },
  }
}
