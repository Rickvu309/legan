export class CostYes {
  readonly #pair: string
  readonly #to: string
  readonly #also: readonly string[]
  constructor(pair: string, to: string, also: readonly string[] = []) {
    this.#pair = pair
    this.#to = to
    this.#also = also
  }

  paidFor(pair: string, to: string): { also?: string[]; paid: true } | null {
    return this.#pair === pair && this.#to === to ? { ...(this.#also.length && { also: [...this.#also] }), paid: true } : null
  }
}

export const pairFor = (old: string, to: string, yes: CostYes | null): { to: string; also?: string[]; paid?: true } => ({ to, ...yes?.paidFor(old, to) })
