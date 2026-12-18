import type { AccountId } from '../../platform/index.ts'
import type { WorkspaceHandle, WorkspaceRecord } from '../workspace/index.ts'
import { pageFormat, type DocxTemplate } from './docxLayout.ts'
import type { DocState } from './store.ts'

export const TEMPLATES_COLLECTION = 'documentTemplates'
export const GUIDELINES_COLLECTION = 'documentGuidelines'

const VALUE_CHARS = 2_000
const GUIDELINE_CHARS = 4_000
const MAX_ITEMS = 40

type Field = { id: string; label: string }
type Guideline = { name: string; text: string }

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const live = (record: WorkspaceRecord | null) => (record && !record.deleted && record.data ? record.data : null)
const oneLine = (text: string, cap: number) => text.replace(/\s+/g, ' ').slice(0, cap).trim()
const quote = (text: string) => `“${text}”`

function fieldsOf(template: Record<string, unknown> | null): Field[] {
  const list = Array.isArray(template?.['fields']) ? (template['fields'] as unknown[]) : []
  return list.flatMap(f => {
    const field = f && typeof f === 'object' ? (f as Record<string, unknown>) : {}
    const id = str(field['id'])
    return id ? [{ id, label: str(field['label']) || id }] : []
  })
}

function idsOf(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.map(str).filter(Boolean))].slice(0, MAX_ITEMS) : []
}

async function templateOf(records: WorkspaceHandle, accountId: AccountId, doc: DocState) {
  const templateId = doc.kind === 'document' ? str(doc.data['template']) : ''
  const template = templateId ? live(await records.get(accountId, TEMPLATES_COLLECTION, templateId)) : null
  const values = doc.data['fields'] && typeof doc.data['fields'] === 'object' ? (doc.data['fields'] as Record<string, unknown>) : {}
  const guidelines = Array.isArray(doc.data['guidelines']) ? idsOf(doc.data['guidelines']) : idsOf(template?.['guidelines'])
  return { templateId, template, values, guidelines }
}

export async function templateFacts(records: WorkspaceHandle, accountId: AccountId, doc: DocState): Promise<string | null> {
  const { templateId, template, values, guidelines: guidelineIds } = await templateOf(records, accountId, doc)
  if (!templateId) return null
  const known = fieldsOf(template)
  const fields = [...known, ...Object.keys(values).filter(id => !known.some(f => f.id === id)).map(id => ({ id, label: id }))].slice(0, MAX_ITEMS)
  const guidelines: Guideline[] = []
  for (const id of guidelineIds) {
    const data = live(await records.get(accountId, GUIDELINES_COLLECTION, id))
    const text = oneLine(str(data?.['text']), GUIDELINE_CHARS)
    if (text) guidelines.push({ name: oneLine(str(data?.['name']), 200) || id, text })
  }
  const name = oneLine(str(template?.['name']), 200)
  const standard = oneLine(str(template?.['standard']), 200)
  const lines: string[] = []
  lines.push(name
    ? `${quote(doc.title)} is made from the template ${quote(name)}${standard ? ` (${standard})` : ''}.`
    : `${quote(doc.title)} is made from a template.`)
  if (fields.length) {
    lines.push('Its fields are kept apart from report.md. Legan prints them above the body, so use their values where the body needs them, do not repeat them as a header, and say in your reply which empty field the body still needs. You cannot change a field; if the person asks, tell them to edit it on the document. The fields are:')
    for (const field of fields) {
      const value = oneLine(str(values[field.id]), VALUE_CHARS)
      lines.push(`- ${oneLine(field.label, 200)}: ${value || 'not filled in yet'}`)
    }
  }
  if (guidelines.length) {
    lines.push('Follow the guidelines this document was made with:')
    for (const g of guidelines) lines.push(`- ${g.name}: ${g.text}`)
  }
  return lines.join('\n')
}

export async function exportTemplate(records: WorkspaceHandle, accountId: AccountId, doc: DocState): Promise<DocxTemplate | null> {
  const { templateId, template, values, guidelines } = await templateOf(records, accountId, doc)
  if (!template) return null
  const fields = Object.fromEntries(Object.entries(values).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v.slice(0, VALUE_CHARS)]] : [])))
  return { layout: str(template['layout']) || templateId, format: pageFormat(template['format']), fields, guidelines }
}

export const TEMPLATE_FILE = 'template.json'
const TEMPLATE_FILE_BYTES = 64_000
const LISTED_TEMPLATES = 20

export async function templateChoices(records: WorkspaceHandle, accountId: AccountId): Promise<string | null> {
  const templates = (await records.list(accountId, TEMPLATES_COLLECTION)).flatMap(r => {
    const data = live(r)
    const name = oneLine(str(data?.['name']), 200)
    return data && name ? [{ id: r.id, name, summary: oneLine(str(data['summary']), 300), fields: fieldsOf(data) }] : []
  }).slice(0, LISTED_TEMPLATES)
  if (!templates.length) return null
  return [
    `This workspace has document templates. Use one only when the person names it or plainly asks for that kind of document; never pick one by guess. To use one, save report.md with the body only and also save ${TEMPLATE_FILE} in this folder as { "template": "<template id>", "fields": { "<field id>": "<value>" } }, with a value only for a field the request gives. Legan makes the document from that template and its fields and prints them above the body, so do not repeat them in report.md. Without ${TEMPLATE_FILE} the document is plain. The templates are:`,
    ...templates.map(t => `- "${t.id}": ${quote(t.name)}${t.summary ? `, ${t.summary}` : ''}${t.fields.length ? ` Fields: ${t.fields.map(f => `"${f.id}" (${oneLine(f.label, 100)})`).join(', ')}.` : ''}`),
  ].join('\n')
}

export type ChosenTemplate = { template: string; fields: Record<string, string>; guidelines: string[] }

export async function chosenTemplate(records: WorkspaceHandle, accountId: AccountId, bytes: Uint8Array): Promise<ChosenTemplate | null> {
  if (bytes.byteLength > TEMPLATE_FILE_BYTES) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return null
  }
  const asked = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  const id = str(asked['template'])
  const template = id ? live(await records.get(accountId, TEMPLATES_COLLECTION, id)) : null
  if (!template) return null
  const given = asked['fields'] && typeof asked['fields'] === 'object' ? (asked['fields'] as Record<string, unknown>) : {}
  const fields = Object.fromEntries(fieldsOf(template).map(f => {
    const value = given[f.id]
    return [f.id, typeof value === 'string' ? value.trim().slice(0, VALUE_CHARS) : '']
  }))
  return { template: id, fields, guidelines: idsOf(template['guidelines']) }
}
