import type { AccountId, Tx } from '../../platform/index.ts'
import { cut, nfc } from '../../platform/whole.ts'
import type { WorkspaceHandle, WorkspaceRecord } from '../workspace/index.ts'
import { ConvertError, writeReport, type ConvertTurn } from './convert.ts'
import { pageFormat, type DocxTemplate } from './docxLayout.ts'
import { parseDocumentBody, type Block, type DocumentBody } from './model.ts'
import type { DocState } from './store.ts'
import type { VersionContent } from './versions.ts'

export const TEMPLATES_COLLECTION = 'documentTemplates'
export const GUIDELINES_COLLECTION = 'documentGuidelines'

const VALUE_CHARS = 2_000
const GUIDELINE_CHARS = 4_000
const MAX_ITEMS = 40
const OUTLINE_CHARS = 20_000
const LISTED_OUTLINES_CHARS = 8_000

type Field = { id: string; label: string }
type Guideline = { name: string; text: string }
export type KnownValues = { from?: string; date?: string }

const MEMOS = new Set(['consulting-memo', 'legal-memo'])
const FILLED_IN = 'Legan fills this in when you leave it out'
const FILLED_RULE = `Where a field says that ${FILLED_IN}, never say in your reply that it is missing or empty.`

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const live = (record: WorkspaceRecord | null) => (record && !record.deleted && record.data ? record.data : null)
const oneLine = (text: string, cap: number) => cut(text.replace(/\s+/g, ' '), cap).trim()
const quote = (text: string) => `“${text}”`

function fieldsOf(template: Record<string, unknown> | null): Field[] {
  const list = Array.isArray(template?.['fields']) ? (template['fields'] as unknown[]) : []
  return list.flatMap(f => {
    const field = f && typeof f === 'object' ? (f as Record<string, unknown>) : {}
    const id = str(field['id'])
    return id ? [{ id, label: str(field['label']) || id }] : []
  })
}

const filledIn = (templateId: string, fieldId: string, known: KnownValues): string => (MEMOS.has(templateId) && (fieldId === 'from' || fieldId === 'date') ? known[fieldId] ?? '' : '')

export async function nameOf(records: WorkspaceHandle, accountId: AccountId, email: string | undefined): Promise<string> {
  const own = email?.trim().toLowerCase()
  if (!own) return ''
  const people = await records.list(accountId, 'people', { fields: ['name', 'email'] })
  return oneLine(str(people.map(live).find(person => str(person?.['email']).toLowerCase() === own)?.['name']), 200)
}

function idsOf(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.map(str).filter(Boolean))].slice(0, MAX_ITEMS) : []
}

async function templateOf(records: WorkspaceHandle, accountId: AccountId, doc: Pick<DocState, 'kind' | 'data'>) {
  const templateId = doc.kind === 'document' ? str(doc.data['template']) : ''
  const template = templateId ? live(await records.get(accountId, TEMPLATES_COLLECTION, templateId)) : null
  const values = doc.data['fields'] && typeof doc.data['fields'] === 'object' ? (doc.data['fields'] as Record<string, unknown>) : {}
  const guidelines = Array.isArray(doc.data['guidelines']) ? idsOf(doc.data['guidelines']) : idsOf(template?.['guidelines'])
  return { templateId, template, values, guidelines }
}

async function guidelineRules(records: WorkspaceHandle, accountId: AccountId, ids: readonly string[]): Promise<string[]> {
  const guidelines: Guideline[] = []
  for (const id of ids) {
    const data = live(await records.get(accountId, GUIDELINES_COLLECTION, id))
    const text = oneLine(str(data?.['text']), GUIDELINE_CHARS)
    if (text) guidelines.push({ name: oneLine(str(data?.['name']), 200) || id, text })
  }
  return guidelines.length ? ['Follow the guidelines this document was made with:', ...guidelines.map(g => `- ${g.name}: ${g.text}`)] : []
}

export async function templateFacts(records: WorkspaceHandle, accountId: AccountId, doc: DocState): Promise<string | null> {
  const { templateId, template, values, guidelines: guidelineIds } = await templateOf(records, accountId, doc)
  if (!templateId) return null
  const fields = (template ? fieldsOf(template) : Object.keys(values).map(id => ({ id, label: id }))).slice(0, MAX_ITEMS)
  const name = oneLine(str(template?.['name']), 200)
  const standard = oneLine(str(template?.['standard']), 200)
  const lines: string[] = []
  lines.push(name
    ? `${quote(doc.title)} is made from the template ${quote(name)}${standard ? ` (${standard})` : ''}.`
    : `${quote(doc.title)} is made from a template.`)
  if (fields.length) {
    const prints = template ? 'Outside the body, Legan prints each one that has a value, so use their values where the body needs them, do not repeat them as a header,' : 'The template was deleted, so Legan prints none of them. Use their values where the body needs them'
    lines.push(`Its fields are kept apart from report.md. ${prints} and say in your reply which empty field the body still needs. You cannot change a field; if the person asks, tell them to edit it on the document. The fields are:`)
    for (const field of fields) {
      const value = oneLine(str(values[field.id]), VALUE_CHARS)
      lines.push(`- ${oneLine(field.label, 200)}: ${value || 'not filled in yet'}`)
    }
  }
  return [...lines, ...(await guidelineRules(records, accountId, guidelineIds))].join('\n')
}

export const hasTemplate = async (records: WorkspaceHandle, accountId: AccountId, id: string, options: { tx: Tx }): Promise<boolean> =>
  live(await records.get(accountId, TEMPLATES_COLLECTION, id, options)) !== null

async function outlineOf(blocks: unknown, turn: ConvertTurn): Promise<string | null> {
  const body = parseDocumentBody(blocks)
  if (!body.ok) return null
  const outline = await writeReport(body.value, turn).then(text => text.trim(), (error: unknown) => {
    if (error instanceof ConvertError) return ''
    throw error
  })
  return outline && outline.length <= OUTLINE_CHARS ? outline : null
}

const written = (blocks: DocumentBody) => blocks.filter(block => block.type !== 'p' || str(block.text))

function isPlanned(blocks: unknown): boolean {
  if (!Array.isArray(blocks) || !blocks.length) return false
  const body = parseDocumentBody(blocks)
  return !body.ok || written(body.value).length > 0
}

function plainBlock(block: Block): string {
  switch (block.type) {
    case 'h': return `${'#'.repeat(block.level ?? 2)} ${block.text}`
    case 'li': return `- ${block.text}`
    case 'ol': return `${block.start ?? 1}. ${block.text}`
    case 'check': return `- [ ] ${block.text}`
    case 'quote': case 'callout': return `> ${block.text}`
    case 'table': return block.rows.map(row => `| ${row.join(' | ')} |`).join('\n')
    case 'p': case 'code': return block.text
    default: return ''
  }
}

function plainOutline(blocks: unknown): string | null {
  const body = parseDocumentBody(blocks)
  return body.ok ? body.value.map(block => plainBlock(block).trim()).filter(Boolean).join('\n') : null
}

const bareWords = (text: string) => ` ${text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('đ', 'd').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `

function namedIn(request: string, templates: readonly { id: string; name: string }[]): Set<string> {
  let left = bareWords(request)
  const named = new Set<string>()
  for (const words of new Set(templates.map(t => bareWords(t.name)).filter(name => name.trim()).toSorted((a, b) => b.length - a.length))) {
    if (!left.includes(words)) continue
    named.add(words)
    while (left.includes(words)) left = left.replace(words, ' | ')
  }
  return new Set(templates.filter(t => named.has(bareWords(t.name))).map(t => t.id))
}

function listedOutlines(templates: readonly { id: string; blocks: unknown }[], named: ReadonlySet<string>): Map<string, string | null> {
  const planned = templates.filter(t => isPlanned(t.blocks)).map(({ id, blocks }) => ({ id, text: plainOutline(blocks) }))
  let used = 0
  return new Map(planned.toSorted((a, b) => Number(named.has(b.id)) - Number(named.has(a.id)) || (a.text?.length ?? 0) - (b.text?.length ?? 0)).map(({ id, text }) => {
    if (text === null || used + text.length > (named.has(id) ? OUTLINE_CHARS : LISTED_OUTLINES_CHARS)) return [id, null]
    used += text.length
    return [id, text]
  }))
}

const OUTLINE_RULE = 'Keep its headings, their order and its fixed wording, and fill in the rest. If the document is in another language than the outline, translate them.'
const OUTLINE_LEFT_OUT = 'Legan cannot give you the outline of this template. Say in your reply that the document does not follow the outline of the template.'
const NOT_GIVEN = 'Its outline is not given here.'
const NOT_GIVEN_RULE = `When you use a template that says “${NOT_GIVEN}”, say in your reply that the document does not follow the outline of the template.`

export async function toolTemplateRules(records: WorkspaceHandle, accountId: AccountId, id: string, known: KnownValues = {}, turn: ConvertTurn = { line: 'starts', account: accountId }): Promise<string | null> {
  const template = live(await records.get(accountId, TEMPLATES_COLLECTION, id))
  if (!template) return null
  const standard = oneLine(str(template['standard']), 200)
  const fields = fieldsOf(template).slice(0, MAX_ITEMS)
  const planned = isPlanned(template['blocks'])
  const outline = planned ? await outlineOf(template['blocks'], turn) : null
  return [
    `Legan makes the document from the template ${quote(oneLine(str(template['name']), 200) || id)}${standard ? ` (${standard})` : ''}, with that template’s page and font.`,
    'Start report.md with one line, “# ” and a title that says in a few words what the document is about: its matter, never the kind of document or the heading of a section. Legan names the document with it and takes the line out of the body.',
    fields.length > 0 && `The template has fields. Outside the body, Legan prints each one that has a value, so do not repeat them in report.md. Save their values as ${TEMPLATE_FILE} in this folder, as { "fields": { "<field id>": "<value>" } }. Give a value only when the request or its files give one, and leave out the others. The fields are:`,
    ...fields.map(field => `- "${field.id}": ${oneLine(field.label, 200)}${filledIn(id, field.id, known) ? `. ${FILLED_IN}.` : ''}`),
    fields.some(field => filledIn(id, field.id, known)) && FILLED_RULE,
    outline && 'After the title, the body starts from the outline between the two lines of ~~~. ' + OUTLINE_RULE,
    outline && `~~~\n${outline}\n~~~`,
    planned && !outline && OUTLINE_LEFT_OUT,
    ...(await guidelineRules(records, accountId, idsOf(template['guidelines']))),
  ].filter(Boolean).join('\n')
}

const folded = (text: string) => oneLine(nfc(text), VALUE_CHARS).toLowerCase()

const levelsOf = (blocks: DocumentBody) => blocks.flatMap(block => (block.type === 'h' ? [block.level ?? 2] : []))

function opensWithSection(body: DocumentBody, outline: DocumentBody): boolean {
  const [lead, next] = written(body)
  const [first] = written(outline)
  if (lead?.type !== 'h' || first?.type !== 'h') return false
  const level = lead.level ?? 2
  if (level === 1 || level !== (first.level ?? 2) || next?.type === 'h') return false
  const [own, planned] = [levelsOf(body), levelsOf(outline)]
  const movedDown = own.some(l => l > level) && !planned.some(l => l > level)
  return !movedDown && own.filter(l => l === level).length <= planned.filter(l => l === level).length
}

export async function titleBesideTemplate(records: WorkspaceHandle, accountId: AccountId, id: string, content: VersionContent): Promise<string> {
  const body = 'body' in content ? content.body : []
  const title = body[0]?.type === 'h' ? str(body[0].text) : ''
  const outline = parseDocumentBody(live(await records.get(accountId, TEMPLATES_COLLECTION, id))?.['blocks'])
  if (!outline.ok) return title
  const named = outline.value.some(block => block.type === 'h' && folded(block.text) === folded(title))
  return named || opensWithSection(body, outline.value) ? '' : title
}

export async function exportTemplate(records: WorkspaceHandle, accountId: AccountId, doc: Pick<DocState, 'kind' | 'data'>): Promise<DocxTemplate | null> {
  const { templateId, template, values, guidelines } = await templateOf(records, accountId, doc)
  if (!template) return null
  const fields = Object.fromEntries(Object.entries(values).flatMap(([k, v]) => (typeof v === 'string' ? [[k, cut(v, VALUE_CHARS)]] : [])))
  const listed = fieldsOf(template).flatMap(({ id, label }) => (str(values[id]) ? [{ id, name: label, value: str(values[id]) }] : []))
  return { layout: str(template['layout']) || templateId, format: pageFormat(template['format']), fields, listed, guidelines }
}

export const TEMPLATE_FILE = 'template.json'
const TEMPLATE_FILE_BYTES = 64_000
const LISTED_TEMPLATES = 20

export async function templateChoices(records: WorkspaceHandle, accountId: AccountId, known: KnownValues = {}, request = ''): Promise<string | null> {
  const stored = (await records.list(accountId, TEMPLATES_COLLECTION)).flatMap(r => {
    const data = live(r)
    const name = oneLine(str(data?.['name']), 200)
    return data && name ? [{ id: r.id, name, summary: oneLine(str(data['summary']), 300), fields: fieldsOf(data), blocks: data['blocks'] }] : []
  })
  if (!stored.length) return null
  const named = namedIn(request, stored)
  const templates = stored.toSorted((a, b) => Number(named.has(b.id)) - Number(named.has(a.id))).slice(0, LISTED_TEMPLATES)
  const outlines = listedOutlines(templates, named)
  const outlineLines = (id: string) => {
    const outline = outlines.get(id)
    return outline === null ? `\n${NOT_GIVEN}` : outline ? `\nIts outline:\n~~~\n${outline}\n~~~` : ''
  }
  return [
    `This workspace has document templates. Use one only when the person names it or plainly asks for that kind of document; never pick one by guess. To use one, save report.md with the title and the body only and also save ${TEMPLATE_FILE} in this folder as { "template": "<template id>", "fields": { "<field id>": "<value>" } }, with a value only for a field the request gives. Legan makes the document from that template. Outside the body, Legan prints each field that has a value, so do not repeat them in report.md. Without ${TEMPLATE_FILE} the document is plain.${[...outlines.values()].some(Boolean) ? ` Where a template has an outline, between two lines of ~~~, the body starts from it. ${OUTLINE_RULE}` : ''}${[...outlines.values()].includes(null) ? ` ${NOT_GIVEN_RULE}` : ''} The templates are:`,
    ...templates.map(t => `- "${t.id}": ${quote(t.name)}${t.summary ? `, ${t.summary}` : ''}${t.fields.length ? ` Fields: ${t.fields.map(f => `"${f.id}" (${oneLine(f.label, 100)}${filledIn(t.id, f.id, known) ? `; ${FILLED_IN}` : ''})`).join(', ')}.` : ''}${outlineLines(t.id)}`),
    ...(templates.some(t => t.fields.some(f => filledIn(t.id, f.id, known))) ? [FILLED_RULE] : []),
  ].join('\n')
}

export type ChosenTemplate = { template: string; fields: Record<string, string>; guidelines: string[] }

function templateFile(bytes: Uint8Array | null): Record<string, unknown> {
  if (!bytes || bytes.byteLength > TEMPLATE_FILE_BYTES) return {}
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export async function chosenTemplate(records: WorkspaceHandle, accountId: AccountId, bytes: Uint8Array | null, picked: string | null, known: KnownValues): Promise<ChosenTemplate | null> {
  const asked = templateFile(bytes)
  const id = picked ?? str(asked['template'])
  const template = id ? live(await records.get(accountId, TEMPLATES_COLLECTION, id)) : null
  if (!template) return null
  const given = asked['fields'] && typeof asked['fields'] === 'object' ? (asked['fields'] as Record<string, unknown>) : {}
  const fields = Object.fromEntries(fieldsOf(template).map(f => {
    const value = given[f.id]
    return [f.id, (typeof value === 'string' ? cut(value.trim(), VALUE_CHARS) : '') || filledIn(id, f.id, known)]
  }))
  return { template: id, fields, guidelines: idsOf(template['guidelines']) }
}
