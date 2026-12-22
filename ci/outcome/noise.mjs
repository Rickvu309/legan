const MEDIAN_OF_3 = 0.67
export const READING_SD = 3
export const AGENT_SD = 1.5

const mean = list => list.reduce((a, b) => a + b, 0) / list.length

export function readingSd(sets) {
  const usable = sets.filter(s => s.length > 1)
  const freedom = usable.reduce((n, s) => n + s.length - 1, 0)
  if (!freedom) return READING_SD
  const squares = usable.reduce((n, s) => n + s.reduce((m, x) => m + (x - mean(s)) ** 2, 0), 0)
  return Math.max(READING_SD, Math.sqrt(squares / freedom))
}

export function realDifference(sd, { artefacts = 1, sameDocuments = true } = {}) {
  const one = Math.hypot(MEDIAN_OF_3 * sd, sameDocuments ? 0 : AGENT_SD)
  return Math.ceil(10 * (2 * Math.SQRT2 * one) / Math.sqrt(artefacts)) / 10
}

export const CLAIM_SD = 0.6

export function realClaims(artefacts = 1) {
  return Math.ceil(2 * Math.SQRT2 * CLAIM_SD * Math.sqrt(artefacts))
}
