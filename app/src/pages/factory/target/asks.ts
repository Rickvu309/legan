import type { Facts } from './target.ts'

type Answer = NonNullable<Facts['answer']>

export type Asked = { asking: string; answered: string; answer: Answer | null; failed: boolean }

export type Asks = {
  subscribe(tell: () => void): () => void
  read(repository: string | null): Asked
  open(repository: string | null): () => void
  ask(repository: string | null, key: string): void
  retry(repository: string | null): void
}

const NEVER: Asked = { asking: '', answered: '', answer: null, failed: false }

export function createAsks(send: (repository: string | null) => Promise<Answer>): Asks {
  const all = new Map<string | null, Asked>()
  const readers = new Map<string | null, number>()
  const watchers = new Set<() => void>()
  const read = (repository: string | null) => all.get(repository) ?? NEVER
  const set = (repository: string | null, asked: Asked) => {
    all.set(repository, asked)
    for (const tell of watchers) tell()
  }

  const start = (repository: string | null, key: string) => {
    const mine: Asked = { ...read(repository), asking: key }
    set(repository, mine)
    const settle = (next: Partial<Asked>) => {
      if (all.get(repository) === mine) set(repository, { ...mine, ...next, answered: key })
    }
    send(repository).then(answer => settle({ answer, failed: false }), () => settle({ failed: true }))
  }

  return {
    subscribe(tell) {
      watchers.add(tell)
      return () => { watchers.delete(tell) }
    },
    read,
    open(repository) {
      readers.set(repository, (readers.get(repository) ?? 0) + 1)
      return () => {
        const left = (readers.get(repository) ?? 1) - 1
        if (left > 0) return void readers.set(repository, left)
        readers.delete(repository)
        all.delete(repository)
      }
    },
    ask(repository, key) {
      if (read(repository).asking !== key) start(repository, key)
    },
    retry(repository) {
      const { asking } = read(repository)
      if (asking) start(repository, asking)
    },
  }
}
