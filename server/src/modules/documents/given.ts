import type { AccountId, Queryable, Tx } from '../../platform/index.ts'
import type { DocState } from './store.ts'
import { contentHash, type DocumentKind } from './versions.ts'
import { noun, quote } from './words.ts'

export const GIVEN_FOLDER = 'documents'
export const GIVEN_TO_READ = 'documents-to-read'
export const SLIDES_PDF_RULE = 'Make no PDF of the slides, and do not promise one.'

export type GivenFile = { doc: DocState; path: string }
export type GivenRow = { document_id: string; n: number; kind: DocumentKind; path: string | null; base_rev: string; base_sha256: string }

type Run = { runId: string; sessionId: string }

export async function keepGiven(q: Queryable, accountId: AccountId, run: Run, docs: readonly DocState[], files: readonly GivenFile[], at: Date): Promise<void> {
  if (!docs.length) return
  const paths = new Map(files.map(({ doc, path }) => [doc.id, path]))
  const rows = docs.map((doc, i) => ({ document_id: doc.id, n: i + 1, kind: doc.kind, path: paths.get(doc.id) ?? null, base_rev: doc.rev, base_sha256: contentHash(doc.content) }))
  await q.query(
    `insert into documents_given (account_id, run_id, session_id, created_at, document_id, n, kind, path, base_rev, base_sha256)
     select $1, $2, $3, $4, document_id, n, kind, path, base_rev, base_sha256
     from jsonb_to_recordset($5::jsonb) as doc(document_id text, n integer, kind text, path text, base_rev bigint, base_sha256 text) on conflict do nothing`,
    [accountId, run.runId, run.sessionId, at, JSON.stringify(rows)],
  )
}

export async function narrowGiven(tx: Tx, accountId: AccountId, runId: string, removed: readonly string[]): Promise<void> {
  await tx.query('update documents_given set path = null where account_id = $1 and run_id = $2 and document_id = any($3)', [accountId, runId, removed])
}

export const givenRows = async (q: Queryable, accountId: AccountId, runId: string): Promise<GivenRow[]> =>
  (await q.query<GivenRow>('select document_id, n, kind, path, base_rev, base_sha256 from documents_given where account_id = $1 and run_id = $2 order by n', [accountId, runId])).rows

export async function markJoined(tx: Tx, accountId: AccountId, runId: string, documentId: string): Promise<void> {
  await tx.query('update documents_given set joined = true where account_id = $1 and run_id = $2 and document_id = $3', [accountId, runId, documentId])
}

export const joinedIn = async (q: Queryable, accountId: AccountId, sessionId: string): Promise<ReadonlySet<string>> =>
  new Set((await q.query<{ id: string }>('select distinct document_id as id from documents_given where account_id = $1 and session_id = $2 and joined', [accountId, sessionId])).rows.map(({ id }) => id))

export const givesText = async (q: Queryable, accountId: AccountId, sessionId: string): Promise<boolean> =>
  (await q.query("select 1 from documents_given where account_id = $1 and session_id = $2 and kind = 'document' and path is not null limit 1", [accountId, sessionId])).rows.length > 0

export function givenFileRules(given: readonly GivenFile[], left: number): string | null {
  if (!given.length && !left) return null
  const only = left ? 'any other document that came with it' : null
  const kinds = new Set(given.map(({ doc }) => doc.kind))
  return [
    given.length > 0 && `Documents that came with this request are files in the folder ${GIVEN_FOLDER}/: ${given.map(({ doc, path }) => `${path} is the ${noun(doc.kind)} ${quote(doc.title)}`).join('; ')}.`,
    given.length > 0 && 'If the person asks for a change to one of them, edit its file in place and make only that change: Legan turns the file into the next version of that document. Keep every other part word for word. Do not save the changed text as report.md, deck.json or any other file: that makes a second document and leaves the first one as it was.',
    given.length > 0 && 'If they ask for something new that is made from one, such as a memo, a summary or slides, leave its file as it is and save the new result as a file of its own.',
    kinds.has('document') && `Keep each .md file there in the Markdown it is written in. It holds only the body, so do not add the title as a heading.`,
    kinds.has('deck') && 'Keep each .json file there valid JSON, and keep the "id" of each slide you change or move.',
    only && `Legan can’t change ${given.length ? only : 'the documents that came with this request'} in this work. If the person asks for a change to one that is not a file here, do not save it as a new document: tell them to open it in Legan and ask there.`,
    given.length > 0 && 'If these rules say that part of this work comes from someone else, Legan keeps your change as a version that the person can choose to use, and the document stays as it is. Say it that way in your reply.',
    kinds.has('document') && 'If the person wants one of these documents as a PDF, make no PDF of it yourself, and do not write that a PDF is attached or missing: Legan makes PDFs from its documents.',
    kinds.has('document') && 'If they want that PDF and you leave the document as it is, tell them that they can download it as a PDF in Legan.',
    kinds.has('document') && 'If they want that PDF and Legan keeps your change as a version, tell them that they can download the document as a PDF in Legan after they choose to use that version.',
    kinds.has('deck') && SLIDES_PDF_RULE,
    'Say that a document was changed only if you saved the change in its own file here. In your reply, call each document by its title, never by a file name, an id or a version mark.',
  ].filter(Boolean).join('\n')
}

export function toReadRules(given: readonly GivenFile[], unread: readonly DocState[]): string | null {
  if (!given.length && !unread.length) return null
  return [
    given.length > 0 && `The folder ${GIVEN_TO_READ}/ holds files to read and not to edit: ${given.map(({ doc, path }) => `${path} is the ${noun(doc.kind)} ${quote(doc.title)}`).join('; ')}. Legan can’t change them in this work. If the person asks for a change to one of them, do not save it as a new deck: tell them to open it in Legan and ask there.`,
    unread.length > 0 && `Legan could not give you the text of ${unread.map(({ title }) => quote(title)).join(', ')}. If your answer may depend on it, say so.`,
  ].filter(Boolean).join('\n')
}

export function unchangedLine(titles: readonly string[]): string | null {
  if (!titles.length) return null
  const names = titles.map(quote)
  return `Legan didn’t change ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`}.`
}
