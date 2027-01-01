import type { DocumentTemplate, PageFormat, PageMargins, TemplateField } from '../../../../shared/index.ts'

export type FieldsDraft = { edited: { from: TemplateField; to: TemplateField }[]; gone: TemplateField[]; added: TemplateField[] }
export type TemplateDraft = {
  words: Partial<Pick<DocumentTemplate, 'name' | 'summary' | 'standard'>>
  page: Partial<Pick<PageFormat, 'font' | 'size'>>
  margins: Partial<PageMargins>
  fields: FieldsDraft
}

export const NO_CHANGES: TemplateDraft = { words: {}, page: {}, margins: {}, fields: { edited: [], gone: [], added: [] } }

const KEYS = ['label', 'placeholder', 'required', 'multiline'] as const
const changesOf = (from: TemplateField, to: TemplateField): Partial<TemplateField> => Object.fromEntries(KEYS.filter(key => from[key] !== to[key]).map(key => [key, to[key]]))
const hasSameWords = (one: TemplateField, other: TemplateField) => one.label === other.label && (one.placeholder ?? '') === (other.placeholder ?? '')

export function fieldsNow(now: readonly TemplateField[], { edited, gone, added }: FieldsDraft): TemplateField[] {
  const there = new Set(now.map(field => field.id))
  const left = now.filter(field => !gone.some(seen => seen.id === field.id && hasSameWords(seen, field)))
  return [
    ...left.map(field => {
      const edit = edited.find(({ from }) => from.id === field.id)
      return edit ? { ...field, ...changesOf(edit.from, edit.to) } : field
    }),
    ...edited.filter(({ from, to }) => !there.has(from.id) && !hasSameWords(from, to)).map(({ to }) => to),
    ...added,
  ]
}

export function editField(draft: FieldsDraft, shown: TemplateField, changes: Partial<TemplateField>): FieldsDraft {
  const next = { ...shown, ...changes }
  if (draft.added.some(field => field.id === shown.id)) return { ...draft, added: draft.added.map(field => (field.id === shown.id ? next : field)) }
  const earlier = draft.edited.find(({ from }) => from.id === shown.id)
  return { ...draft, edited: [...draft.edited.filter(edit => edit !== earlier), { from: earlier?.from ?? shown, to: { ...(earlier?.to ?? shown), ...changes } }] }
}

export function removeField(draft: FieldsDraft, now: readonly TemplateField[], id: string): FieldsDraft {
  const others = <T extends { id: string }>(list: T[]) => list.filter(field => field.id !== id)
  return { edited: draft.edited.filter(({ from }) => from.id !== id), added: others(draft.added), gone: [...others(draft.gone), ...now.filter(field => field.id === id)] }
}

export function templateNow<T extends Omit<DocumentTemplate, 'id'>>(now: T, { words, page, margins, fields }: TemplateDraft): T {
  return { ...now, ...words, format: { ...now.format, ...page, margins: { ...now.format.margins, ...margins } }, fields: fieldsNow(now.fields || [], fields) }
}

export function templateSaved<T extends Omit<DocumentTemplate, 'id'>>(now: T, draft: TemplateDraft): T {
  const words = Object.fromEntries(Object.entries(draft.words).map(([key, text]) => [key, text.trim()]))
  const next = templateNow(now, { ...draft, words })
  return { ...next, fields: next.fields.filter(field => field.label.trim()).map(field => ({ ...field, label: field.label.trim() })) }
}
