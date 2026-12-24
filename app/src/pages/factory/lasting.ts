type Criterion = { id: string; text: string }

export type CriterionSource = { requirement: string; criterion: Criterion }

const COUNTED = /^c\d+$/
const LONGEST_ID = 64

const joined = ({ requirement, criterion }: CriterionSource): string => `${criterion.id}-${requirement}`.slice(0, LONGEST_ID)

export const lastingId = (source: CriterionSource): string => (COUNTED.test(source.criterion.id) ? joined(source) : source.criterion.id)

export const carries = (own: Criterion, source: CriterionSource): boolean => {
  if (own.id === joined(source)) return true
  if (COUNTED.test(own.id) || COUNTED.test(source.criterion.id)) return own.text.trim() === source.criterion.text.trim()
  return own.id === source.criterion.id
}
