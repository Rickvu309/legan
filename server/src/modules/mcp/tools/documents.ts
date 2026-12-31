import { z } from 'zod'
import { parseId, ToolRefused } from '../../../platform/index.ts'
import { fenced, lineOf } from '../kinds/facts.ts'
import { oneLine } from '../names.ts'
import { MISSING, type Named } from '../scope.ts'
import type { AgentTool, ToolParts, WriteTool } from '../types.ts'

const id = z.string().min(1).max(128)
const FORMAT = 'Markdown: #, ## and ### headings, paragraphs, one-level lists, - [ ] tasks, > quotes, tables, code fences, bold, italic, underline as <u>, strikethrough and links. A line with only [Picture: what it shows] is a picture that is there already: keep, move or remove that line, with its number, but a picture can’t be added. A line with only [LEG-1](legan:issue/LEG-1) or [name](legan:doc/ID) is a live link to an issue or a document that this connection can open. Don’t repeat the title as a heading.'

const input = {
  id: id.optional().describe('The document to change. Leave it out to make a new one.'),
  revision: z.int().min(0).optional().describe('Needed with id: the revision that read gave with the text you are changing. If the document has changed since, nothing is saved.'),
  project: id.optional().describe('For a new document: the project it goes into. Give either project or issue.'),
  issue: id.optional().describe('For a new document: the issue it goes on.'),
  title: z.string().trim().min(1).optional().describe('One line. Needed for a new document.'),
  text: z.string().optional().describe(`The whole text, with everything that should stay, at most 200 KB. ${FORMAT}`),
  edits: z.array(z.strictObject({ find: z.string().min(1).describe('Text that occurs exactly once in the Markdown that read gave, copied exactly.'), replace: z.string() })).min(1).max(100).optional().describe('Small changes to a document that is there, made one after another. Give either edits or text.'),
  fields: z.never({ error: 'The fields of a template can only be filled in by a person, on the page of the document. Leave fields out.' }).optional(),
}

type Given = Parameters<WriteTool<typeof input>['write']>[0]

function askedOf({ id: known, revision, project, issue, title, text, edits }: Given): { on: { project: string } | { issue: string } } | { known: string; revision: number } {
  if (text !== undefined && edits) throw new ToolRefused('Give either text or edits, not both. Nothing was saved.')
  if (known === undefined) {
    if (edits || revision !== undefined) throw new ToolRefused('To change a document, give its id. A new document takes a title, a text and a project or an issue.')
    if (title === undefined || text === undefined) throw new ToolRefused('A new document needs a title and a text.')
    if (project !== undefined && issue === undefined) return { on: { project } }
    if (issue !== undefined && project === undefined) return { on: { issue } }
    throw new ToolRefused('Say where the new document goes: give either project or issue.')
  }
  if (parseId('file', known)) throw new ToolRefused('This is a file. Only the text of a document can be changed here, so nothing was saved.')
  if (project !== undefined || issue !== undefined) throw new ToolRefused('A document that is there stays where it is. Leave project and issue out.')
  if (revision === undefined) throw new ToolRefused('Read the document first, then give the revision that you read.')
  if (title === undefined && text === undefined && !edits) throw new ToolRefused('Give a text, edits or a title.')
  return { known, revision }
}

export const LEFT_OUT = {
  no_image: 'the address of an image, because only a person can add a picture',
  no_rule: 'a line of dashes between two parts, which a document doesn’t have',
  no_note: 'a footnote, or a link address that nothing uses',
  no_html: 'HTML that a document can’t hold, such as <div> or a comment',
  no_link: 'an address that a link can’t have',
  no_language: 'the language of a code block',
  no_cells: 'the cells of a table row past its last column',
} as const
const facts = { change: ['created', 'changed', 'unchanged'], version: 'number', no_image: 'boolean', no_rule: 'boolean', no_note: 'boolean', no_html: 'boolean', no_link: 'boolean', no_language: 'boolean', no_cells: 'boolean' } as const
const SAID = { created: 'Made the document', changed: 'Saved the document', unchanged: 'The document already says this, so nothing changed' }
type Change = keyof typeof SAID
const isChange = (value: unknown): value is Change => facts.change.some(one => one === value)

export function documentsTools({ platform: { db }, records, documents: { forAgents } }: Pick<ToolParts, 'platform' | 'records' | 'documents'>): readonly AgentTool[] {
  const save: WriteTool<typeof input> = {
    name: 'save_document',
    title: 'Create or change a document',
    words: 'Makes a new document in a project or on an issue, or changes the text or title of one that is there, by its whole text or by exact find and replace. Every save is a version that people see with your name, and can compare and restore. Parts you don’t change keep their comments, pictures and tables. It doesn’t change decks, files or the fields of a template.',
    app: 'office', level: 'act', writes: true, destructive: false, idempotent: true,
    input, facts,

    async write(given, call) {
      const asked = askedOf(given)
      const { actor: { workspace, person, agent } } = call
      const reader = { workspace, person }
      const [title, words] = [given.title === undefined ? undefined : oneLine(given.title, Infinity), { text: given.text, edits: given.edits }]
      const saved = (document: string, { dropped }: Awaited<ReturnType<typeof forAgents.draft>>, { change, before, after, version }: Awaited<ReturnType<typeof forAgents.change>>) =>
        ({ records: [{ kind: 'document', id: document, before, after }], facts: { change, ...(version !== null && { version }), ...Object.fromEntries(dropped.map(kind => [`no_${kind}`, true])) } })

      if ('on' in asked) {
        const draft = await forAgents.draft(reader, null, { title, ...words })
        const on: Named = 'issue' in asked.on ? { issues: [asked.on.issue] } : { projects: [asked.on.project] }
        return call.save(async (tx, scope) => {
          await scope.require(on)
          const place = await forAgents.placeOf(tx, reader, asked.on)
          const named: Named = { ...draft.links, issues: [...draft.links.issues, ...(place.issue ? [place.issue] : [])], projects: place.project ? [place.project] : [] }
          return scope.change(named, async newId => {
            const document = await newId('documents')
            return saved(document, draft, await forAgents.create(tx, reader, agent, document, place, draft))
          })
        })
      }

      const { known, revision } = asked
      const seen = await db.tx(async tx => {
        const scope = await call.scopeIn(tx)
        await scope.require({ documents: [known] })
        return forAgents.open(tx, reader, known, revision, links => scope.keep(links, ({ type, ref }): Named => ({ [type === 'issue' ? 'issues' : 'documents']: [ref] })))
      })
      const draft = await forAgents.draft(reader, seen, { title, ...words })
      return call.save(async (tx, scope) => {
        await scope.require({ documents: [known] })
        await forAgents.hold(tx, reader, known)
        return scope.change({ ...draft.links, documents: [known, ...draft.links.documents] }, async () => saved(known, draft, await forAgents.change(tx, reader, agent, seen, draft)))
      })
    },

    async answer({ records: [record], facts: { change, version, ...others } }, call) {
      const [row] = await db.tx(async tx => (await call.scopeIn(tx)).list('documents', { ids: record ? [record.id] : [] }))
      if (!record || !row?.data) throw new ToolRefused(MISSING)
      const title = oneLine(row.data.title)
      const outside = records.isOutside({ ...row.data })
      const hasMoved = row.rev !== record.after
      const said = `${isChange(change) ? SAID[change] : SAID.changed}${typeof version === 'number' ? `, as version ${version}` : ''}.`
      const leftOut = Object.entries(LEFT_OUT).flatMap(([name, words]) => (others[name] ? [words] : []))
      return {
        text: [lineOf('document', { id: row.id }, { own: `revision ${row.rev}` }), fenced(title, outside), said, ...(leftOut.length ? [`Not in the document: ${leftOut.join('; ')}.`] : []), ...(hasMoved ? ['Somebody has changed it since. Read it again before you change it.'] : [])].join('\n'),
        data: { id: row.id, rev: row.rev, change, ...(version !== undefined && { version }), title, outside, ...(leftOut.length && { left_out: leftOut }), ...(hasMoved && { changed_since: true }) },
      }
    },
  }
  return [save]
}
